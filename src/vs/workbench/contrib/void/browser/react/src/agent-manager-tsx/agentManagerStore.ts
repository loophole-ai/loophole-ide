/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

/**
 * agentManagerStore - singleton pub/sub store for the agent manager editor tab.
 *
 * Every agent is one CLI session working in one directory: the workspace itself
 * ("local") or a worktree of it. Agents run independently, so several can be
 * streaming at the same time. The list of agents survives a reload through the
 * workspace storage; transcripts are reloaded from the CLI session.
 */

import { useSyncExternalStore } from 'react'

export type AgentStatus = 'idle' | 'running' | 'error'
export type ToolRowStatus = 'running' | 'success' | 'error'

export interface AgentToolRow {
	id: string
	name: string
	title: string
	status: ToolRowStatus
}

export interface AgentMessage {
	id: string
	role: 'user' | 'assistant'
	text: string
	tools: AgentToolRow[]
}

export interface AgentPermission {
	id: string
	sessionID: string
	action: string
	resources: string[]
	message?: string
}

export interface AgentSession {
	id: string
	title: string
	/** Directory the agent works in. */
	directory: string
	/** True when `directory` is a worktree created for this agent. */
	isWorktree: boolean
	/** Short name shown under the title (the worktree folder name, or "local"). */
	location: string
	/** "providerID/modelID", or '' for the CLI default. */
	model: string
	cliSessionId?: string
	/** Approve edits and commands without asking. */
	autoApprove: boolean
	status: AgentStatus
	error?: string
	messages: AgentMessage[]
	permissions: AgentPermission[]
	cost?: number
	createdAt: number
	/** Transcript was loaded from the CLI (or there is nothing to load). */
	hydrated: boolean
}

export interface ManagerState {
	rootDir: string
	projectID?: string
	sessions: AgentSession[]
	activeId?: string
	/** Tabs that are open, in order. */
	openIds: string[]
	sidebarCollapsed: boolean
}

const initial: ManagerState = { rootDir: '', sessions: [], openIds: [], sidebarCollapsed: false }

let state: ManagerState = initial
const listeners = new Set<() => void>()

const emit = () => { listeners.forEach(l => l()) }

export const agentManagerStore = {
	get: () => state,
	subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } },

	set(patch: Partial<ManagerState>) {
		state = { ...state, ...patch }
		emit()
	},

	reset() {
		state = initial
		emit()
	},

	add(session: AgentSession) {
		state = { ...state, sessions: [...state.sessions, session], openIds: [...state.openIds, session.id], activeId: session.id }
		emit()
	},

	update(id: string, fn: (s: AgentSession) => AgentSession) {
		state = { ...state, sessions: state.sessions.map(s => s.id === id ? fn(s) : s) }
		emit()
	},

	remove(id: string) {
		const openIds = state.openIds.filter(x => x !== id)
		const activeId = state.activeId === id ? openIds[openIds.length - 1] : state.activeId
		state = { ...state, sessions: state.sessions.filter(s => s.id !== id), openIds, activeId }
		emit()
	},

	open(id: string) {
		state = { ...state, openIds: state.openIds.includes(id) ? state.openIds : [...state.openIds, id], activeId: id }
		emit()
	},

	closeTab(id: string) {
		const idx = state.openIds.indexOf(id)
		const openIds = state.openIds.filter(x => x !== id)
		const activeId = state.activeId === id ? (openIds[idx] ?? openIds[idx - 1]) : state.activeId
		state = { ...state, openIds, activeId }
		emit()
	},

	// ---- transcript helpers ----

	addUserMessage(id: string, text: string) {
		this.update(id, s => ({
			...s,
			messages: [...s.messages,
				{ id: `u-${Date.now()}`, role: 'user', text, tools: [] },
				{ id: `a-${Date.now()}`, role: 'assistant', text: '', tools: [] },
			],
		}))
	},

	setAssistantText(id: string, text: string) {
		this.update(id, s => ({ ...s, messages: mapLastAssistant(s.messages, m => ({ ...m, text })) }))
	},

	setTools(id: string, tools: AgentToolRow[]) {
		this.update(id, s => ({ ...s, messages: mapLastAssistant(s.messages, m => ({ ...m, tools })) }))
	},

	addPermission(id: string, p: AgentPermission) {
		this.update(id, s => s.permissions.some(x => x.id === p.id) ? s : { ...s, permissions: [...s.permissions, p] })
	},

	removePermission(id: string, permissionId: string) {
		this.update(id, s => ({ ...s, permissions: s.permissions.filter(p => p.id !== permissionId) }))
	},
}

const mapLastAssistant = (messages: AgentMessage[], fn: (m: AgentMessage) => AgentMessage): AgentMessage[] => {
	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i].role === 'assistant') {
			const next = messages.slice()
			next[i] = fn(messages[i])
			return next
		}
	}
	return messages
}

export const useAgentManager = (): ManagerState =>
	useSyncExternalStore(agentManagerStore.subscribe, agentManagerStore.get)

// ---- persistence ----

const STORAGE_KEY = 'loophole.agentManager.sessions.v1'

type StoredSession = Pick<AgentSession, 'id' | 'title' | 'directory' | 'isWorktree' | 'location' | 'model' | 'cliSessionId' | 'autoApprove' | 'createdAt'>

export const serializeSessions = (): string => {
	const s = agentManagerStore.get()
	const sessions: StoredSession[] = s.sessions.map(({ id, title, directory, isWorktree, location, model, cliSessionId, autoApprove, createdAt }) =>
		({ id, title, directory, isWorktree, location, model, cliSessionId, autoApprove, createdAt }))
	return JSON.stringify({ sessions, openIds: s.openIds, activeId: s.activeId, sidebarCollapsed: s.sidebarCollapsed })
}

export const restoreSessions = (raw: string | undefined): void => {
	if (!raw) return
	try {
		const parsed = JSON.parse(raw) as { sessions?: StoredSession[]; openIds?: string[]; activeId?: string; sidebarCollapsed?: boolean }
		const sessions: AgentSession[] = (parsed.sessions ?? []).map(s => ({
			...s,
			status: 'idle',
			messages: [],
			permissions: [],
			hydrated: !s.cliSessionId,
		}))
		const ids = new Set(sessions.map(s => s.id))
		const openIds = (parsed.openIds ?? []).filter(id => ids.has(id))
		agentManagerStore.set({
			sessions,
			openIds,
			activeId: parsed.activeId && ids.has(parsed.activeId) ? parsed.activeId : openIds[0],
			sidebarCollapsed: parsed.sidebarCollapsed === true,
		})
	} catch {
		// a bad record only loses the saved tabs
	}
}

export const STORAGE_KEY_AGENTS = STORAGE_KEY
