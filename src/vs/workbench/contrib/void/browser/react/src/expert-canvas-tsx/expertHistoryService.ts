/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

/**
 * expertHistoryService — durable, encrypted, on-disk history for the Expert
 * Canvas. This is **deliberately separate** from chat history
 * (`IChatThreadService`, `loophole.chatThreadStorage`) and from any Loophole
 * CLI session (`cliSessionId`): expert runs are saved locally, in their own
 * folder, encrypted at rest, and never uploaded or replayed into a CLI session.
 *
 * Folder layout (inside the first workspace folder, or app storage when no
 * workspace is open):
 *
 *   <root>/.loophole/experts-history/<id>.expert.enc   (one encrypted run per file)
 *
 * Each `.expert.enc` file holds an `IEncryptionService.encrypt`-ed JSON
 * `ExpertHistoryEntry`. Encryption uses VS Code's `IEncryptionService`
 * (Electron `safeStorage`); when the OS has no secure keystore it falls back
 * to a plain-text backend, which `isEncryptionAvailable()` reports. We never
 * claim stronger protection than `isEncryptionAvailable()`.
 *
 * The service is a plain singleton (not a VS Code `IService`): the expert
 * canvas store is framework-free, so call `init()` once from a component that
 * has a `ServicesAccessor`, then `saveCurrent()` / `list()` / `load()` /
 * `delete()`.
 *
 * WHY THIS FILE LIVES IN react/src/expert-canvas-tsx/ AND NOT IN browser/:
 * the React build bundles everything inside react/ and leaves everything outside
 * it external. A copy of this file in browser/ would import its own, second
 * `expertCanvasStore` (a different module instance from the one the canvas and
 * the runner mutate), so it would watch a store that never changes: nothing was
 * ever saved and a restored run went into a store nobody rendered. Keep it next
 * to the store. Workbench services are only used as types and arrive via init().
 */

import { URI } from '../../../../../../../base/common/uri.js';
import { VSBuffer } from '../../../../../../../base/common/buffer.js';
import type { IFileService } from '../../../../../../../platform/files/common/files.js';
import type { IWorkspaceContextService } from '../../../../../../../platform/workspace/common/workspace.js';
import type { IEncryptionService } from '../../../../../../../platform/encryption/common/encryptionService.js';
import type { IEnvironmentService } from '../../../../../../../platform/environment/common/environment.js';
import { expertCanvasStore } from './expertCanvasStore.js';
import type { ToolActivity } from './expertCanvasStore.js';
import { ExpertState, resetExperts } from './expertCanvasRunState.js';

/**
 * What is kept of one expert. Only the transcript and outcome: the avatar, prompt and
 * access come from the live expert definitions on restore. Saving them would pin old
 * avatar URLs (which change between builds) and stale prompts into every history file.
 */
export type SavedExpert = Pick<ExpertState, 'id' | 'status' | 'skipReason' | 'messages'>;

/** One saved expert run. `id` is filesystem-safe; `lastModified` ms epoch. */
export interface ExpertHistoryEntry {
	id: string;
	title: string;
	createdAt: number;
	lastModified: number;
	goal: string;
	experts: SavedExpert[];
	toolActivities: ToolActivity[];
}

export interface ExpertHistoryServices {
	fileService: IFileService;
	workspaceContextService: IWorkspaceContextService;
	encryptionService: IEncryptionService;
	/** Fallback root when no workspace folder is open. */
	environmentService?: IEnvironmentService;
}

const FOLDER_NAME = '.loophole';
const HISTORY_SUBFOLDER = 'experts-history';
const FILE_SUFFIX = '.expert.enc';
const SCHEMA_VERSION = 1;

interface Envelope { version: number; entry: ExpertHistoryEntry; }

// ── module state ──────────────────────────────────────────────────────────────

let services: ExpertHistoryServices | null = null;
let historyDirUri: URI | null = null;
let historyDirReady: Promise<void> | null = null;
let currentId: string | null = null;

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeStore: (() => void) | null = null;
const SAVE_DEBOUNCE_MS = 800;

let encryptionAvailable: boolean | null = null;

// Set while a saved run is being put back on the canvas. Restoring notifies the store like
// any change, and saving that would rewrite the entry with a new timestamp, so opening an
// old run would move it to the top of the list.
let restoring = false;

// Resolves once initExpertHistory has wired services and the folder exists.
// Callers that can run before init (e.g. a child component's mount effect,
// which React runs BEFORE the parent's) await this instead of seeing [].
let resolveReady: () => void = () => { };
const ready = new Promise<void>(res => { resolveReady = res; });

const changeListeners = new Set<() => void>();
const notifyChanged = () => { changeListeners.forEach(fn => { try { fn(); } catch { /* listener error */ } }); };

/** Fires after a history entry is written or deleted on disk. Returns unsubscribe. */
export function onExpertHistoryChanged(fn: () => void): () => void {
	changeListeners.add(fn);
	return () => { changeListeners.delete(fn); };
}

const createdAtCache = new Map<string, number>();

// ── helpers ─────────────────────────────────────────────────────────────────

const sanitize = (s: string): string => s.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 120);

const now = () => Date.now();

function computeRoot(): URI | null {
	if (!services) return null;
	const folders = services.workspaceContextService.getWorkspace().folders;
	if (folders.length > 0) return URI.joinPath(folders[0].uri, FOLDER_NAME, HISTORY_SUBFOLDER);
	// No workspace: keep history out of the project, in app storage.
	// `workspaceStorageHome` / `appSharedDataHome` are on `IEnvironmentService`.
	const base = services.environmentService?.workspaceStorageHome
		?? services.environmentService?.appSharedDataHome;
	if (base) return URI.joinPath(base, FOLDER_NAME, HISTORY_SUBFOLDER);
	return null;
}

async function ensureDir(): Promise<URI | null> {
	if (!services) return null;
	if (historyDirUri && historyDirReady) { await historyDirReady; return historyDirUri; }
	const root = computeRoot();
	if (!root) return null;
	historyDirUri = root;
	historyDirReady = (async () => {
		try { await services!.fileService.createFolder(root); } catch { /* already exists */ }
	})();
	await historyDirReady;
	return historyDirUri;
}

/** The part of each expert worth keeping, with transient streaming flags cleared. */
function slimExperts(experts: SavedExpert[]): SavedExpert[] {
	return experts
		.filter(e => e.messages.length > 0 || e.status !== 'idle')
		.map(e => ({
			id: e.id,
			status: e.status,
			...(e.skipReason ? { skipReason: e.skipReason } : {}),
			messages: (e.messages ?? []).map(m => ({ role: m.role, content: m.content, isStreaming: false })),
		}));
}

/**
 * Saved experts back onto the live roster. Anything still `working` when the run was saved
 * can never finish now (the window closed or the run was stopped), so it is shown as failed
 * rather than as a spinner that never ends.
 */
function toCanvasExperts(saved: SavedExpert[]): ExpertState[] {
	const byId = new Map(saved.map(e => [e.id, e]));
	return resetExperts().map((fresh): ExpertState => {
		const s = byId.get(fresh.id);
		if (!s) return fresh;
		return {
			...fresh,
			status: s.status === 'working' ? 'failed' : s.status,
			skipReason: s.skipReason,
			messages: (s.messages ?? []).map(m => ({ role: m.role, content: m.content, isStreaming: false })),
		};
	});
}

/** An approval or tool that was open when the run was saved cannot be answered any more. */
function settleTools(tools: ToolActivity[]): ToolActivity[] {
	return tools.map(t =>
		t.status === 'pending' || t.status === 'running' || t.status === 'awaiting-approval'
			? { ...t, status: 'error' as const, result: 'Interrupted before it finished.', params: undefined }
			: { ...t, params: undefined }
	);
}

async function writeEntry(entry: ExpertHistoryEntry): Promise<void> {
	if (!services) return;
	const dir = await ensureDir();
	if (!dir) return;
	const envelope: Envelope = { version: SCHEMA_VERSION, entry };
	const json = JSON.stringify(envelope);
	const encrypted = await services.encryptionService.encrypt(json);
	const fileUri = URI.joinPath(dir, `${sanitize(entry.id)}${FILE_SUFFIX}`);
	await services.fileService.writeFile(fileUri, VSBuffer.fromString(encrypted));
	notifyChanged();
}

async function readEntry(fileUri: URI): Promise<ExpertHistoryEntry | null> {
	if (!services) return null;
	try {
		const content = await services.fileService.readFile(fileUri);
		const raw = content.value.toString();
		const decrypted = await services.encryptionService.decrypt(raw);
		const parsed = JSON.parse(decrypted) as Partial<Envelope> & Partial<ExpertHistoryEntry>;
		// Tolerate both `{version, entry}` envelopes and a bare entry.
		const entry = (parsed.entry ?? parsed) as ExpertHistoryEntry;
		if (!entry || typeof entry.id !== 'string') return null;
		entry.experts = slimExperts(entry.experts ?? []);
		entry.toolActivities = entry.toolActivities ?? [];
		return entry;
	} catch {
		return null; // unreadable / undecryptable / corrupt file: skip, don't crash history
	}
}

// ── public API ──────────────────────────────────────────────────────────────

/** Wire up services. Safe to call once at component mount; idempotent. */
export async function initExpertHistory(svcs: ExpertHistoryServices): Promise<void> {
	services = svcs;
	historyDirUri = null;
	historyDirReady = null;
	try { encryptionAvailable = await svcs.encryptionService.isEncryptionAvailable(); }
	catch { encryptionAvailable = false; }
	// Persist every change to the in-memory canvas store, regardless of which
	// surface (sidebar / editor page) is mounted.
	if (!unsubscribeStore) unsubscribeStore = expertCanvasStore.subscribe(() => { if (!restoring) saveCurrent(); });
	try { await ensureDir(); }
	finally {
		// Always release waiters, even if folder setup threw, so the list never hangs.
		resolveReady();
		notifyChanged();
	}
}

/** Whether the OS provided a real secure keystore for encryption. */
export function isEncryptionAvailable(): boolean { return encryptionAvailable === true; }

/** The on-disk history folder, or null if it cannot be computed. */
export async function historyFolderUri(): Promise<URI | null> { return ensureDir(); }

/** Absolute string path of the history folder for display. */
export async function historyFolderPath(): Promise<string | null> {
	const uri = await ensureDir();
	return uri ? uri.fsPath : null;
}

/** Snapshot the current canvas and persist it (debounced). Never touches CLI sessions. */
export function saveCurrent(): void {
	if (!services) return;
	if (saveTimer) clearTimeout(saveTimer);
	saveTimer = setTimeout(() => { void flush(); }, SAVE_DEBOUNCE_MS);
}

/** Persist immediately (e.g. on unmount / explicit save). */
export async function flush(): Promise<void> {
	if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
	if (!services) return;
	const state = expertCanvasStore.getState();
	const toolActivities = expertCanvasStore.getToolActivities();

	// Nothing worth saving: no goal, no messages, no activity.
	const hasContent =
		(state.currentGoal?.trim().length ?? 0) > 0 ||
		state.experts.some(e => e.messages.length > 0) ||
		toolActivities.length > 0;
	if (!hasContent) return;

	const timestamp = now();
	if (!currentId) currentId = `expert-${timestamp}-${Math.random().toString(36).slice(2, 8)}`;
	const firstExpertMsg = state.experts.flatMap(e => e.messages).find(m => m.role === 'user')?.content;
	const title = (state.currentGoal?.trim() || firstExpertMsg?.trim() || 'Expert run').slice(0, 100);

	const entry: ExpertHistoryEntry = {
		id: currentId,
		title,
		createdAt: createdAtCache.get(currentId) ?? timestamp,
		lastModified: timestamp,
		goal: state.currentGoal ?? '',
		experts: slimExperts(state.experts),
		toolActivities: toolActivities.map(t => ({ ...t, params: undefined })), // don't retain file contents
	};
	createdAtCache.set(currentId, entry.createdAt);
	await writeEntry(entry);
}

/** Reset which run subsequent saves update; call when starting a fresh run. */
export function beginNewEntry(): void { currentId = null; }

/** The id saves are currently appending to, if any. */
export function currentEntryId(): string | null { return currentId; }

/** List saved expert runs, newest first. */
export async function listExpertHistory(): Promise<ExpertHistoryEntry[]> {
	await ready;
	if (!services) return [];
	const dir = await ensureDir();
	if (!dir) return [];
	try {
		if (!(await services.fileService.exists(dir))) return [];
		const stat = await services.fileService.resolve(dir);
		const files = (stat.children ?? []).filter(c => c.isFile && c.name.endsWith(FILE_SUFFIX));
		const entries = await Promise.all(files.map(f => readEntry(f.resource)));
		return entries.filter((e): e is ExpertHistoryEntry => e !== null)
			.sort((a, b) => b.lastModified - a.lastModified);
	} catch {
		return [];
	}
}

/** Load a saved run and restore it into the canvas store. Not a CLI session. */
export async function restoreExpertHistory(id: string): Promise<boolean> {
	// Loading a run replaces the canvas, which would pull it out from under a run in progress.
	if (expertCanvasStore.getState().isRunning) return false;
	const entries = await listExpertHistory();
	const entry = entries.find(e => e.id === id);
	if (!entry) return false;
	currentId = entry.id;
	createdAtCache.set(entry.id, entry.createdAt);
	restoring = true;
	try {
		expertCanvasStore.restore({
			currentGoal: entry.goal,
			isRunning: false,
			experts: toCanvasExperts(entry.experts),
		}, settleTools(entry.toolActivities));
	} finally {
		restoring = false;
	}
	return true;
}

/** Delete a saved expert run. */
export async function deleteExpertHistory(id: string): Promise<void> {
	if (!services) return;
	const dir = await ensureDir();
	if (!dir) return;
	try { await services.fileService.del(URI.joinPath(dir, `${sanitize(id)}${FILE_SUFFIX}`)); }
	catch { /* already gone */ }
	if (currentId === id) currentId = null;
	notifyChanged();
}
