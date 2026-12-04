/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, FileText, HelpCircle, Loader2, Pencil, Search, Terminal, X } from 'lucide-react';
import '../styles.css';
import { useAccessor, useIsDark } from '../util/services.js';
import {
	enabledExpertIds,
	expertCanvasStore,
	expertModelRef,
	modelLabel,
	type ExpertQuestion,
	type ExpertState,
	type ToolActivity,
} from './expertCanvasStore.js';
import { VOID_TOGGLE_SETTINGS_ACTION_ID } from '../../../voidSettingsPane.js';
import { EXPERTS, expertById, toolDisplayName } from './expertDefs.js';
import { parsePlan, parseQaVerdict, runExpert, planPromptFor } from './expertRunner.js';
import { beginNewEntry, flush, initExpertHistory } from './expertHistoryService.js';
import { ExpertHistoryList } from './ExpertHistoryList.js';
import { ExpertQuestions, hasPendingQuestion } from './ExpertQuestionCard.js';

/** How many times QA may send the work back to the engineer before the team stops. */
const MAX_FIX_ROUNDS = 2;

/** Re-renders when any `loophole.experts.*` setting changes. */
const useExpertsConfigVersion = (): number => {
	const accessor = useAccessor();
	const configService = accessor.get('IConfigurationService');
	const [version, setVersion] = useState(0);
	useEffect(() => {
		const disposable = configService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('loophole.experts')) { setVersion(v => v + 1); }
		});
		return () => disposable.dispose();
	}, [configService]);
	return version;
};

// Action IDs — must match expertCanvasEditorPane.ts exactly
const OPEN_EXPERT_CANVAS_TOGGLE_ACTION_ID = 'workbench.action.loophole.expertCanvas.toggle';
const OPEN_EXPERT_CANVAS_FRESH_ACTION_ID  = 'workbench.action.loophole.expertCanvas.open';

// ── Status styling ───────────────────────────────────────────────────────────
const STATUS_DOT: Record<string, string> = {
	idle:    'bg-loophole-fg-4',
	working: 'bg-yellow-400 animate-pulse',
	done:    'bg-green-500',
	failed:  'bg-red-500',
	skipped: 'bg-loophole-fg-4 opacity-50',
};

const STATUS_LABEL: Record<string, string> = {
	idle:    'Queued',
	working: 'Working',
	done:    'Done',
	failed:  'Failed',
	skipped: 'Skipped',
};

// ── @mention helpers ─────────────────────────────────────────────────────────
function parseMention(text: string): { expertId: string; message: string } | null {
	const match = text.match(/^@(\w+)\s*(.*)/s);
	if (!match) return null;
	const expert = expertById(match[1]);
	if (!expert) return null;
	return { expertId: expert.id, message: match[2].trim() || text };
}

function getAtQuery(text: string, cursorPos: number): string | null {
	const match = text.slice(0, cursorPos).match(/@(\w*)$/);
	return match ? match[1] : null;
}

// ── Expert Card ───────────────────────────────────────────────────────────────
const ExpertCard = ({ expert, status, model, isSelected, onClick }: {
	expert: (typeof EXPERTS)[number];
	status: string;
	model: string;
	isSelected: boolean;
	onClick: () => void;
}) => (
	<div
		onClick={onClick}
		title={status === 'skipped' ? expert.skipReason : undefined}
		className={`rounded-lg p-2.5 cursor-pointer border transition-all bg-loophole-bg-1
			${isSelected ? 'border-loophole-border-1' : 'border-loophole-border-3 hover:border-loophole-border-2'}`}
	>
		<div className="flex items-center gap-1.5 mb-1.5">
			<img
				src={expert.avatar}
				alt={expert.name}
				width={24} height={24}
				className="rounded flex-shrink-0"
				style={{ imageRendering: 'pixelated' }}
			/>
			<div className="flex-1 min-w-0">
				<div className="flex items-center gap-1.5">
					<span className="text-xs font-semibold text-loophole-fg-1 truncate">{expert.name}</span>
					<span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${STATUS_DOT[status] ?? STATUS_DOT.idle}`} />
				</div>
				<div className="text-[10px] text-loophole-fg-4 truncate">{expert.role}</div>
			</div>
		</div>
		<div className="flex items-center justify-between gap-1">
			<span className="text-[10px] text-loophole-fg-4 bg-loophole-bg-2 rounded px-1.5 py-0.5 truncate min-w-0">
				{model}
			</span>
			{status !== 'idle' && (
				<span className="text-[9px] text-loophole-fg-4 flex-shrink-0">
					{STATUS_LABEL[status] ?? status}
				</span>
			)}
		</div>
	</div>
);

// ── @mention Dropdown ─────────────────────────────────────────────────────────
const MentionDropdown = ({ query, onSelect }: { query: string; onSelect: (id: string) => void }) => {
	const filtered = EXPERTS.filter(e =>
		e.id.startsWith(query.toLowerCase()) || e.name.toLowerCase().startsWith(query.toLowerCase())
	);
	if (filtered.length === 0) return null;
	return (
		<div className="absolute bottom-full left-0 mb-1 w-full bg-loophole-bg-1 border border-loophole-border-2 rounded-md overflow-hidden z-50">
			{filtered.map(e => (
				<div
					key={e.id}
					onMouseDown={ev => { ev.preventDefault(); onSelect(e.id); }}
					className="flex items-center gap-2 px-2.5 py-1.5 cursor-pointer hover:bg-loophole-bg-2 transition-colors"
				>
					<img src={e.avatar} alt={e.name} width={16} height={16} className="rounded flex-shrink-0" style={{ imageRendering: 'pixelated' }} />
					<span className="text-xs font-medium text-loophole-fg-1">{e.name}</span>
					<span className="text-[10px] text-loophole-fg-4 ml-auto">{e.role}</span>
				</div>
			))}
		</div>
	);
};

// ── Live activity feed ────────────────────────────────────────────────────────
//
// Shown in place of the expert grid once a run starts. Each expert that has been
// asked to work gets a card: its task, the tool calls it is making, and a short
// summary when it finishes. Edits and commands that need the user's OK are asked
// inside the card of the expert that wants them.

type TurnKind = 'working' | 'waiting' | 'done' | 'failed' | 'queued';

const PILL_CLS: Record<TurnKind, string> = {
	working: 'text-yellow-400 bg-yellow-400/10',
	waiting: 'text-blue-400 bg-blue-400/10',
	done:    'text-green-400 bg-green-400/10',
	failed:  'text-red-400 bg-red-400/10',
	queued:  'text-loophole-fg-4 border border-loophole-border-3',
};

const PLAN_DOT_CLS: Record<TurnKind, string> = {
	working: 'bg-yellow-400',
	waiting: 'bg-blue-400',
	done:    'bg-green-400',
	failed:  'bg-red-400',
	queued:  'bg-loophole-border-2',
};

/** Wall-clock time each expert spent working, for the "Done · 14s" pill. */
const useExpertTimings = (experts: ExpertState[]): Record<string, string> => {
	const ref = useRef<Record<string, { start: number; end?: number }>>({});
	const times = ref.current;
	const now = Date.now();
	const out: Record<string, string> = {};
	for (const e of experts) {
		const cur = times[e.id];
		if (e.status === 'working') {
			if (!cur || cur.end) times[e.id] = { start: now };
		} else if (e.status === 'done' || e.status === 'failed') {
			if (cur && !cur.end) cur.end = now;
		} else {
			delete times[e.id];
		}
		const t = times[e.id];
		if (t?.end) {
			const secs = Math.max(1, Math.round((t.end - t.start) / 1000));
			out[e.id] = secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`;
		}
	}
	return out;
};

const lastOutputOf = (e: ExpertState): string => {
	for (let i = e.messages.length - 1; i >= 0; i--) {
		const m = e.messages[i];
		if (m.role === 'assistant' && m.content.trim()) return m.content;
	}
	return '';
};

/** One bullet per non-empty line, without the markdown list markers. */
const summaryLines = (text: string): string[] =>
	text.split('\n').map(l => l.replace(/^\s*(?:[-*\u2022]|\d+\.)\s+/, '').trim()).filter(Boolean);

/** The task an expert was given, taken from the message the pipeline sent it. */
const taskOf = (e: ExpertState, planned?: string): string => {
	if (e.id === 'sara') return 'Choosing who is needed for this goal';
	const first = e.messages.find(m => m.role === 'user')?.content ?? '';
	const fromSara = first.match(/Your task from Sara:\s*(.+)/);
	const line = (fromSara ? fromSara[1] : (first.split('\n')[0] || planned || '')).trim();
	return line.length > 140 ? `${line.slice(0, 139)}\u2026` : line;
};

/** `read Settings.tsx` -> `Settings.tsx`. */
const toolTarget = (t: ToolActivity): string =>
	t.title.toLowerCase().startsWith(t.toolName.toLowerCase()) ? t.title.slice(t.toolName.length).trim() : t.title;

const ToolIcon = ({ name }: { name: string }) => {
	const n = name.toLowerCase();
	const cls = 'flex-shrink-0 text-loophole-fg-4';
	if (n === 'question') return <HelpCircle size={12} className={cls} />;
	if (/(bash|shell|command|run)/.test(n)) return <Terminal size={12} className={cls} />;
	if (/(edit|write|patch|create|delete)/.test(n)) return <Pencil size={12} className={cls} />;
	if (/(grep|glob|search|find|list)/.test(n)) return <Search size={12} className={cls} />;
	return <FileText size={12} className={cls} />;
};

/** Renders `code` spans and drops stray markdown bold markers. */
const Inline = ({ text }: { text: string }) => (
	<>
		{text.split(/(`[^`]+`)/).map((part, i) =>
			part.length > 2 && part.startsWith('`') && part.endsWith('`')
				? <code key={i} className="font-mono text-[10px] bg-loophole-bg-2 rounded px-1">{part.slice(1, -1)}</code>
				: <React.Fragment key={i}>{part.replace(/\*\*/g, '')}</React.Fragment>
		)}
	</>
);

const FeedAvatar = ({ expert, size = 28 }: { expert: ExpertState | (typeof EXPERTS)[number]; size?: number }) => (
	<img
		src={expert.avatar}
		alt={expert.name}
		width={size}
		height={size}
		className="rounded-md flex-shrink-0 border border-loophole-border-4"
		style={{ imageRendering: 'pixelated', width: size, height: size }}
	/>
);

const ToolRow = ({ tool, waiting }: { tool: ToolActivity; waiting?: boolean }) => {
	const right =
		waiting ? <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse" title="Waiting for your answer" />
			: tool.status === 'success' ? <Check size={12} className="text-green-400" />
			: tool.status === 'error' || tool.status === 'rejected' ? <X size={12} className="text-red-400" />
				: tool.status === 'awaiting-approval' ? null
					: <Loader2 size={12} className="animate-spin text-yellow-400" />;
	return (
		<li className="flex items-center gap-2 px-2.5 py-0.5 text-[11px] text-loophole-fg-3" title={tool.result}>
			<ToolIcon name={tool.toolName} />
			<span className="flex-shrink-0">{toolDisplayName(tool.toolName)}</span>
			<code className="font-mono text-loophole-fg-1 truncate min-w-0">{toolTarget(tool)}</code>
			<span className="ml-auto flex-shrink-0 flex">{right}</span>
		</li>
	);
};

const ApproveBox = ({ expertName, tool }: { expertName: string; tool: ToolActivity }) => (
	<div className="m-2 p-2 rounded-md border border-blue-400/45 bg-blue-400/10 flex items-center gap-2 flex-wrap">
		<span className="flex-1 min-w-[120px] text-[11px] text-loophole-fg-1 break-words">
			{expertName} wants to {toolDisplayName(tool.toolName).toLowerCase()}{' '}
			<code className="font-mono text-[10px]">{toolTarget(tool)}</code>
		</span>
		<button
			type="button"
			onClick={() => expertCanvasStore.resolveApproval(tool.id, false)}
			className="text-[11px] px-2 py-0.5 rounded border border-loophole-border-3 text-loophole-fg-2 hover:border-loophole-border-1 transition-colors"
		>
			Reject
		</button>
		<button
			type="button"
			onClick={() => expertCanvasStore.resolveApproval(tool.id, true)}
			className="text-[11px] px-2 py-0.5 rounded bg-blue-500 text-white font-semibold hover:brightness-110 transition"
		>
			Approve
		</button>
	</div>
);

const SummaryBox = ({ lines, failed }: { lines: string[]; failed: boolean }) => (
	<div className={`mt-2 rounded-lg border px-2.5 py-2 ${failed ? 'border-red-400/35 bg-red-400/10' : 'border-green-400/35 bg-green-400/10'}`}>
		<div className={`flex items-center gap-1.5 text-[11px] font-semibold mb-0.5 ${failed ? 'text-red-400' : 'text-green-400'}`}>
			{failed ? <X size={13} /> : <Check size={13} />}
			{failed ? 'Failed' : 'Summary'}
		</div>
		<ul className="list-disc pl-4 text-[11px] text-loophole-fg-1 space-y-0.5 max-h-48 overflow-y-auto break-words">
			{lines.map((l, i) => <li key={i}><Inline text={l} /></li>)}
		</ul>
	</div>
);

const ExpertTurn = ({ expert, kind, task, tools, questions, elapsed, isRunning, children }: {
	expert: ExpertState;
	kind: TurnKind;
	task: string;
	tools: ToolActivity[];
	questions: ExpertQuestion[];
	elapsed?: string;
	isRunning: boolean;
	children?: React.ReactNode;
}) => {
	// Open while the expert works so its steps are visible, then fold away once
	// it is done and the summary has taken over.
	const [open, setOpen] = useState(true);
	useEffect(() => {
		if (expert.status === 'working') setOpen(true);
		else if (expert.status === 'done') setOpen(false);
	}, [expert.status]);

	const isSara = expert.id === 'sara';
	const pending = tools.filter(t => t.status === 'awaiting-approval');
	const working = kind === 'working' || kind === 'waiting';
	const showWork = !isSara && (tools.length > 0 || working);

	const pill =
		kind === 'working' ? <>{<Loader2 size={11} className="animate-spin" />}{isSara ? 'Planning' : 'Working'}</>
			: kind === 'waiting' ? <>Waiting for you</>
				: kind === 'done' ? <><Check size={11} />{isSara ? 'Plan ready' : `Done${elapsed ? ` \u00b7 ${elapsed}` : ''}`}</>
					: kind === 'failed' ? <>Failed</>
						: <>{isRunning ? 'Waiting' : 'Not run'}</>;

	const out = lastOutputOf(expert);
	const lines = (kind === 'done' && !isSara) || kind === 'failed' ? summaryLines(out) : [];

	return (
		<div className={`flex gap-2.5 ${kind === 'queued' ? 'opacity-70' : ''}`}>
			<FeedAvatar expert={expert} />
			<div className="flex-1 min-w-0">
				<div className="flex items-center gap-1.5 min-h-[28px] flex-wrap">
					<span className="text-sm font-semibold text-loophole-fg-1">{expert.name}</span>
					<span className="text-[10px] text-loophole-fg-4">{expert.role}</span>
					<span className={`ml-auto inline-flex items-center gap-1 text-[10px] px-2 py-px rounded-full ${PILL_CLS[kind]}`}>{pill}</span>
				</div>
				{task && <p className="text-[11px] text-loophole-fg-3 mb-1.5 break-words">{task}</p>}

				{showWork && (
					<div className={`rounded-lg border bg-loophole-bg-1 overflow-hidden ${working ? 'border-yellow-400/35' : 'border-loophole-border-4'}`}>
						{working && <div className="h-0.5 bg-yellow-400/60 animate-pulse" />}
						<button
							type="button"
							onClick={() => setOpen(o => !o)}
							aria-expanded={open}
							className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[11px] text-loophole-fg-3 hover:bg-loophole-bg-2 transition-colors"
						>
							<ChevronRight size={12} className={`flex-shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} />
							<span>{working ? `${expert.name} is working` : 'Show work'}</span>
							<span className="ml-auto text-[10px] text-loophole-fg-4">{tools.length} step{tools.length === 1 ? '' : 's'}</span>
						</button>
						{open && tools.length > 0 && (
							<ul className="border-t border-loophole-border-4 py-1">
								{tools.map(t => <ToolRow key={t.id} tool={t} waiting={t.toolName.toLowerCase() === 'question' && t.status !== 'success' && t.status !== 'error' && hasPendingQuestion(questions, expert.id)} />)}
							</ul>
						)}
						{pending.map(t => <ApproveBox key={t.id} expertName={expert.name} tool={t} />)}
					</div>
				)}

				<ExpertQuestions questions={questions} expertName={expert.name} />

				{children}
				{lines.length > 0 && <SummaryBox lines={lines} failed={kind === 'failed'} />}
			</div>
		</div>
	);
};

const ActivityFeed = ({ experts, toolActivities, questions, goal, enabledIds, isRunning }: {
	experts: ExpertState[];
	toolActivities: ToolActivity[];
	questions: ExpertQuestion[];
	goal: string;
	enabledIds: string[];
	isRunning: boolean;
}) => {
	const scrollRef = useRef<HTMLDivElement>(null);
	const stickToBottom = useRef(true);
	const timings = useExpertTimings(experts);

	// Sara's plan, parsed the same way the pipeline parses it, so the plan shown
	// here is always the plan that is actually being run.
	const sara = experts.find(e => e.id === 'sara');
	const saraOut = sara?.status === 'done' ? lastOutputOf(sara) : '';
	const planSteps = useMemo(
		() => (saraOut ? parsePlan(goal, saraOut, enabledIds).steps : []),
		[goal, saraOut, enabledIds],
	);

	const plannedTask = new Map(planSteps.map(s => [s.expertId, s.task]));
	const order = ['sara', ...planSteps.map(s => s.expertId), ...EXPERTS.map(e => e.id)];
	const seen = new Set<string>();
	const visible = order
		.filter(id => !seen.has(id) && !!seen.add(id))
		.map(id => experts.find(e => e.id === id))
		.filter((e): e is ExpertState => !!e)
		// An expert appears once it has something to show, or once Sara has
		// queued it. Experts she did not assign never appear.
		.filter(e => e.messages.length > 0 || e.status === 'working' || (plannedTask.has(e.id) && e.status === 'idle'));

	const toolsOf = (id: string) => toolActivities.filter(t => t.expertId === id);
	const kindOf = (e: ExpertState): TurnKind =>
		e.status === 'working' ? (toolsOf(e.id).some(t => t.status === 'awaiting-approval') || hasPendingQuestion(questions, e.id) ? 'waiting' : 'working')
			: e.status === 'done' ? 'done'
				: e.status === 'failed' ? 'failed'
					: 'queued';

	// Follow new activity, unless the user has scrolled up to read something.
	useEffect(() => {
		const el = scrollRef.current;
		if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
	});

	return (
		<div
			ref={scrollRef}
			onScroll={e => {
				const el = e.currentTarget;
				stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
			}}
			className="flex-1 overflow-y-auto px-3 py-3 flex flex-col gap-3.5"
		>
			{goal && (
				<div className="self-end max-w-[90%] rounded-lg rounded-br-sm border border-loophole-border-3 bg-loophole-bg-1 px-2.5 py-1.5 text-sm text-loophole-fg-1 whitespace-pre-wrap break-words">
					{goal}
				</div>
			)}

			{visible.map(expert => {
				const kind = kindOf(expert);
				return (
					<ExpertTurn
						key={expert.id}
						expert={expert}
						kind={kind}
						task={taskOf(expert, plannedTask.get(expert.id))}
						tools={toolsOf(expert.id)}
						questions={questions.filter(q => q.expertId === expert.id)}
						elapsed={timings[expert.id]}
						isRunning={isRunning}
					>
						{expert.id === 'sara' && kind === 'done' && planSteps.length > 0 && (
							<div className="rounded-lg border border-loophole-border-4 bg-loophole-bg-1 px-2.5 py-2">
								<div className="text-[11px] text-loophole-fg-3 mb-1.5 line-clamp-2 break-words">Goal: {goal}</div>
								<ol className="space-y-1">
									{planSteps.map(step => {
										const member = experts.find(e => e.id === step.expertId);
										if (!member) return null;
										return (
											<li key={step.expertId} className="flex items-center gap-2 text-[11px] text-loophole-fg-3">
												<span className={`w-2 h-2 rounded-full flex-shrink-0 ${PLAN_DOT_CLS[kindOf(member)]}`} />
												<FeedAvatar expert={member} size={18} />
												<span className="min-w-0 break-words">
													<b className="font-semibold text-loophole-fg-2">{member.name}</b> {'\u00b7'} {step.task}
												</span>
											</li>
										);
									})}
								</ol>
							</div>
						)}
					</ExpertTurn>
				);
			})}
		</div>
	);
};

// ── Main ExpertCanvas ─────────────────────────────────────────────────────────
export const ExpertCanvas = () => {
	const isDark = useIsDark();
	const accessor = useAccessor();
	const configService = accessor.get('IConfigurationService');
	const configVersion = useExpertsConfigVersion();

	const [storeState, setStoreState] = useState(() => expertCanvasStore.getState());
	const [toolActivities, setToolActivities] = useState(() => expertCanvasStore.getToolActivities());
	const [questions, setQuestions] = useState(() => expertCanvasStore.getQuestions());
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [prompt, setPrompt] = useState('');
	const [atQuery, setAtQuery] = useState<string | null>(null);

	const textareaRef = useRef<HTMLTextAreaElement>(null);

	// One cancellation flag for the whole pipeline. Previously each expert
	// overwrote a single `abortRef`, so Stop killed one request and the
	// sequential `await runExpert(...)` chain happily moved on to the next one.
	const cancelledRef = useRef(false);
	const isCancelled = useCallback(() => cancelledRef.current, []);

	useEffect(() => expertCanvasStore.subscribe(() => {
		setStoreState({ ...expertCanvasStore.getState() });
		setToolActivities([...expertCanvasStore.getToolActivities()]);
		setQuestions([...expertCanvasStore.getQuestions()]);
	}), []);

	// Wire the encrypted, on-disk expert history (separate from chat + CLI).
	useEffect(() => {
		void initExpertHistory({
			fileService: accessor.get('IFileService'),
			workspaceContextService: accessor.get('IWorkspaceContextService'),
			encryptionService: accessor.get('IEncryptionService'),
			environmentService: accessor.get('IEnvironmentService'),
		});
		return () => { void flush(); };
	}, [accessor]);

	const { experts: storeExperts, isRunning } = storeState;

	// Enabled experts, straight from settings. An expert turned off in Settings
	// does not appear in a run at all, rather than sitting at "Pending" forever.
	const enabledExperts = useMemo(
		() => {
			const ids = enabledExpertIds(configService, EXPERTS.map(e => e.id));
			return EXPERTS.filter(e => ids.includes(e.id));
		},
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[configService, configVersion],
	);

	const counts = {
		done:    storeExperts.filter(e => e.status === 'done').length,
		working: storeExperts.filter(e => e.status === 'working').length,
		idle:    storeExperts.filter(e => e.status === 'idle').length,
		failed:  storeExperts.filter(e => e.status === 'failed').length,
		skipped: storeExperts.filter(e => e.status === 'skipped').length,
	};

	// Once a run starts, the grid gives way to the live activity feed. With no run
	// (or after Clear) the original grid is shown unchanged.
	const showFeed = isRunning || storeExperts.some(e => e.status !== 'idle' || e.messages.length > 0);
	const enabledIds = useMemo(() => enabledExperts.map(e => e.id), [enabledExperts]);

	const openToggle = useCallback(() => {
		accessor.get('ICommandService').executeCommand(OPEN_EXPERT_CANVAS_TOGGLE_ACTION_ID);
	}, [accessor]);

	const openFresh = useCallback(() => {
		accessor.get('ICommandService').executeCommand(OPEN_EXPERT_CANVAS_FRESH_ACTION_ID);
	}, [accessor]);

	const openSettings = useCallback(() => {
		accessor.get('ICommandService').executeCommand(VOID_TOGGLE_SETTINGS_ACTION_ID);
	}, [accessor]);

	// ── Team pipeline, driven by Sara's plan ──
	const runTeam = useCallback(async (goal: string) => {
		cancelledRef.current = false;
		beginNewEntry();
		expertCanvasStore.reset(goal, enabledExperts.map(e => e.id));
		openFresh();

		const sara = expertById('sara')!;
		// Sara always runs, and always first, even if she is disabled: without a
		// plan there is no roster. She has no tools, so this is one round trip.
		try {
			await runExpert({
				accessor,
				expert: sara,
				userMessage: `${goal}\n\n${planPromptFor(enabledExperts)}`,
				isCancelled,
			});
		} catch (err) {
			console.error('[ExpertCanvas] sara failed', err);
		}

		if (isCancelled()) { expertCanvasStore.setRunning(false); return; }

		const saraOut = lastOutputOf('sara');
		const { steps } = parsePlan(goal, saraOut, enabledExperts.map(e => e.id));

		// Everyone Sara did not assign is explicitly marked skipped, so the
		// canvas never shows an expert that was simply not asked to do anything.
		const assigned = new Set(steps.map(s => s.expertId));
		for (const e of enabledExperts) {
			if (e.id !== 'sara' && !assigned.has(e.id)) {
				expertCanvasStore.skipExpert(e.id, 'Sara did not assign this expert a task for this goal.');
			}
		}

		if (steps.length === 0) {
			expertCanvasStore.setRunning(false);
			return;
		}

		// Each step gets everything the earlier steps concluded. Context is
		// accumulated rather than threaded pairwise so the last expert in a long
		// roster still knows what the first one found.
		const handoff: string[] = [`Sara's plan:\n${saraOut}`];
		try {
			for (const step of steps) {
				if (isCancelled()) break;
				const expert = expertById(step.expertId);
				if (!expert) continue;
				const out = await runExpert({
					accessor,
					expert,
					userMessage: `${goal}\n\nYour task from Sara: ${step.task}${step.why ? `\nReason: ${step.why}` : ''}`,
					priorContext: handoff.join('\n\n'),
						isCancelled,
				});
				if (out) handoff.push(`${expert.name}:\n${out}`);

				// QA found problems: send them back to the engineer, then have QA
				// check again, like a real team. Capped so a stubborn failure
				// ends the run instead of looping forever.
				if (expert.id === 'jake' && out) {
					// Whoever builds in this plan gets the problems back: Karl, else Nora.
					const inPlan = (id: string) => steps.some(st => st.expertId === id);
					const isEnabled = (id: string) => enabledExperts.some(e => e.id === id);
					const fixer = ['karl', 'nora'].find(inPlan) ?? ['karl', 'nora'].find(isEnabled);
					const fixerExpert = fixer ? expertById(fixer) : undefined;
					let report = out;
					for (let round = 1; fixerExpert && round <= MAX_FIX_ROUNDS && !isCancelled(); round++) {
						const verdict = parseQaVerdict(report);
						if (verdict === 'pass' || verdict === 'unknown') break;

						const fixOut = await runExpert({
							accessor,
							expert: fixerExpert,
							userMessage: `${goal}\n\nQA (Jake) found problems with the work. Fix every one of them in the code, then re-run what failed to confirm.\n\nJake's report:\n${report}`,
							priorContext: handoff.join('\n\n'),
							isCancelled,
						});
						if (!fixOut || isCancelled()) break;
						handoff.push(`${fixerExpert.name} (fix ${round}):\n${fixOut}`);

						const recheck = await runExpert({
							accessor,
							expert,
							userMessage: `${goal}\n\n${fixerExpert.name} fixed the problems you reported. Run the same checks again, plus anything the fix could have broken, and report.`,
							priorContext: handoff.join('\n\n'),
							isCancelled,
						});
						if (!recheck) break;
						handoff.push(`Jake (re-check ${round}):\n${recheck}`);
						report = recheck;
					}
				}
			}
		} catch (err) {
			console.error('[ExpertCanvas] team run error', err);
		} finally {
			expertCanvasStore.setRunning(false);
		}
	}, [accessor, enabledExperts, openFresh, isCancelled]);

	/** The last assistant message an expert produced this run. */
	const lastOutputOf = (expertId: string): string => {
		const msgs = expertCanvasStore.getState().experts.find(e => e.id === expertId)?.messages ?? [];
		for (let i = msgs.length - 1; i >= 0; i--) {
			if (msgs[i].role === 'assistant' && msgs[i].content) return msgs[i].content;
		}
		return '';
	};

	// ── Direct @mention ──
	const runMention = useCallback(async (expertId: string, message: string) => {
		cancelledRef.current = false;
		const expert = expertById(expertId);
		if (!expert) return;
		beginNewEntry();
		expertCanvasStore.directMessage(expertId, message);
		openFresh();
		try {
			await runExpert({ accessor, expert, userMessage: message, isCancelled });
		} finally {
			expertCanvasStore.setRunning(false);
		}
	}, [accessor, openFresh, isCancelled]);

	const handleRun = useCallback(async () => {
		const text = prompt.trim();
		if (!text || isRunning) return;
		setPrompt('');
		setAtQuery(null);
		const mention = parseMention(text);
		if (mention) {
			await runMention(mention.expertId, mention.message || text);
		} else {
			await runTeam(text);
		}
	}, [prompt, isRunning, runMention, runTeam]);

	const handleAbort = useCallback(() => {
		cancelledRef.current = true;
		// Release anything blocked on a decision, or the agent loop would hang
		// waiting for an approval that is never coming.
		expertCanvasStore.rejectAllApprovals();
		expertCanvasStore.setRunning(false);
	}, []);

	const handleChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
		const val = e.target.value;
		setPrompt(val);
		setAtQuery(getAtQuery(val, e.target.selectionStart ?? val.length));
	}, []);

	const handleMentionSelect = useCallback((expertId: string) => {
		const expert = expertById(expertId);
		if (!expert) return;
		setPrompt(p => p.replace(/@\w*$/, `@${expert.name} `));
		setAtQuery(null);
		textareaRef.current?.focus();
	}, []);

	// ── Render ──
	return (
		<div className={`@@loophole-scope ${isDark ? 'dark' : ''}`} style={{ width: '100%', height: '100%' }}>
			<div className="relative w-full h-full bg-loophole-bg-2 text-loophole-fg-1 flex flex-col overflow-hidden">

				{/* ── Header ── */}
				<div className="flex-shrink-0 flex items-center px-3 pt-3 pb-2 border-b border-loophole-border-4">
					<span className="text-sm font-semibold text-loophole-fg-1 flex-1">Experts</span>
					{showFeed && !isRunning && (
						<button
							onClick={() => expertCanvasStore.clear()}
							className="text-[10px] text-loophole-fg-4 hover:text-loophole-fg-2 px-1.5 py-0.5 mr-1 rounded border border-transparent hover:border-loophole-border-3 transition-colors"
							title="Clear this run and go back to the expert list"
						>
							Clear
						</button>
					)}
					<button
						onClick={openToggle}
						className="text-[10px] text-loophole-fg-4 hover:text-loophole-fg-2 px-1.5 py-0.5 rounded border border-transparent hover:border-loophole-border-3 transition-colors"
						title="Open Expert Canvas tab"
					>
						Canvas ↗
					</button>
				</div>

				{/* ── Stats bar ── */}
				<div className="flex-shrink-0 flex items-center gap-3 px-3 py-1.5 border-b border-loophole-border-4">
					{[
						{ label: 'done',    cls: 'bg-green-500',     count: counts.done },
						{ label: 'working', cls: 'bg-yellow-400',    count: counts.working },
						{ label: 'queued',  cls: 'bg-loophole-fg-4', count: counts.idle },
						{ label: 'failed',  cls: 'bg-red-500',       count: counts.failed },
						{ label: 'skipped', cls: 'bg-loophole-fg-4', count: counts.skipped },
					].filter(s => s.count > 0).map(({ label, cls, count }) => (
						<span key={label} className="flex items-center gap-1">
							<span className={`w-1.5 h-1.5 rounded-full ${cls}`} />
							<span className="text-[10px] text-loophole-fg-4">{count} {label}</span>
						</span>
					))}
					{storeExperts.length === 0 && (
						<span className="text-[10px] text-loophole-fg-4">no run yet</span>
					)}
				</div>

				{/* ── Run view: roster strip + live activity ── */}
				{showFeed && (
					<>
						<div className="flex-shrink-0 flex gap-2 px-3 py-2 border-b border-loophole-border-4 overflow-x-auto">
							{EXPERTS.map(expert => {
								const isEnabled = enabledExperts.some(e => e.id === expert.id);
								const status = isEnabled ? (storeExperts.find(e => e.id === expert.id)?.status ?? 'idle') : 'skipped';
								return (
									<button
										key={expert.id}
										type="button"
										title={`${expert.name} \u00b7 ${expert.role}`}
										onClick={() => { setPrompt(`@${expert.name} `); textareaRef.current?.focus(); }}
										className={`relative flex-shrink-0 transition-opacity ${status === 'skipped' ? 'opacity-30' : status === 'idle' ? 'opacity-60 hover:opacity-100' : ''}`}
									>
										<img src={expert.avatar} alt={expert.name} width={26} height={26}
											className="rounded-md border border-loophole-border-4" style={{ imageRendering: 'pixelated' }} />
										<span className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-loophole-bg-2 ${STATUS_DOT[status] ?? STATUS_DOT.idle}`} />
									</button>
								);
							})}
						</div>
						<ActivityFeed
							experts={storeExperts}
							toolActivities={toolActivities}
							questions={questions}
							goal={storeState.currentGoal}
							enabledIds={enabledIds}
							isRunning={isRunning}
						/>
					</>
				)}

				{/* ── Expert grid ── */}
				<div className={`flex-1 overflow-y-auto p-3 ${showFeed ? 'hidden' : ''}`}>
					<div className="grid grid-cols-2 gap-2">
						{EXPERTS.map(expert => {
							const state = storeExperts.find(e => e.id === expert.id);
							const isEnabled = enabledExperts.some(e => e.id === expert.id);
							return (
								<ExpertCard
									key={expert.id}
									expert={{
										...expert,
										// A disabled expert has no state of its own, so say
										// why it is showing as skipped rather than leaving the
										// tooltip empty.
										skipReason: isEnabled ? state?.skipReason : 'Disabled in Settings > Experts.',
									}}
									status={isEnabled ? (state?.status ?? 'idle') : 'skipped'}
									model={modelLabel(expertModelRef(configService, expert.id))}
									isSelected={selectedId === expert.id}
									onClick={() => {
										setSelectedId(p => p === expert.id ? null : expert.id);
										setPrompt(`@${expert.name} `);
										textareaRef.current?.focus();
									}}
								/>
							);
						})}
					</div>

					{enabledExperts.length < EXPERTS.length && (
						<p className="text-[10px] text-loophole-fg-4 mt-2 text-center">
							Some experts are disabled.{' '}
							<button onClick={openSettings} className="text-loophole-fg-2 underline">Enable them in Settings &gt; Experts</button>
						</p>
					)}

					{!isRunning && storeExperts.every(e => e.messages.length === 0) && (
						<div className="text-center py-5 text-loophole-fg-4 text-xs mt-2">
							<div className="text-loophole-fg-3 mb-0.5">Describe a goal, or</div>
							<div><span className="text-loophole-fg-2">@mention</span> an expert directly</div>
						</div>
					)}

					{/* Saved runs, like "Previous Threads" in the chat sidebar. Encrypted, local, separate from chat + CLI.
					    Lives in the landing view, so it is hidden together with the grid once a run is on screen. */}
					<ExpertHistoryList />
				</div>

				{/* ── Input Box ── */}
				<div className="flex-shrink-0 p-2 border-t border-loophole-border-4">
					<div className="relative flex flex-col p-2 rounded-md bg-loophole-bg-1 border border-loophole-border-3 focus-within:border-loophole-border-1 hover:border-loophole-border-1 transition-colors">
						{atQuery !== null && (
							<MentionDropdown query={atQuery} onSelect={handleMentionSelect} />
						)}

						<textarea
							ref={textareaRef}
							className="w-full resize-none bg-transparent outline-none text-xs text-loophole-fg-1 placeholder:text-loophole-fg-4 min-h-[56px] max-h-[140px] px-0.5 py-0.5"
							placeholder={isRunning ? 'Team working...' : 'Goal, or @sara @leo @karl...'}
							value={prompt}
							disabled={isRunning}
							onChange={handleChange}
							onKeyDown={e => {
								if (e.key === 'Escape' && atQuery !== null) {
									e.preventDefault();
									setAtQuery(null);
									return;
								}
								if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && atQuery === null) {
									e.preventDefault();
									handleRun();
								}
							}}
							onBlur={() => setTimeout(() => setAtQuery(null), 150)}
						/>

						<div className="flex items-center justify-end mt-1">
							{isRunning ? (
								<button
									type="button"
									onClick={handleAbort}
									className="rounded-full flex items-center justify-center w-[22px] h-[22px] bg-white cursor-pointer flex-shrink-0"
									title="Stop"
								>
									<svg className="fill-black" viewBox="0 0 24 24" width="10" height="10">
										<rect x="3" y="3" width="18" height="18" rx="3" />
									</svg>
								</button>
							) : (
								<button
									type="button"
									onClick={handleRun}
									disabled={!prompt.trim()}
									className={`rounded-full flex items-center justify-center w-[22px] h-[22px] bg-white flex-shrink-0 transition-opacity
										${!prompt.trim() ? 'opacity-40 cursor-default' : 'cursor-pointer'}`}
									title="Run (↵)"
								>
									<svg width="22" height="22" viewBox="0 0 20 20" fill="none">
										<path fill="black" fillRule="evenodd" clipRule="evenodd"
											d="M5.293 9.707a1 1 0 010-1.414l4-4a1 1 0 011.414 0l4 4a1 1 0 01-1.414 1.414L11 7.414V15a1 1 0 11-2 0V7.414L6.707 9.707a1 1 0 01-1.414 0z" />
									</svg>
								</button>
							)}
						</div>
					</div>
				</div>

			</div>
		</div>
	);
};
