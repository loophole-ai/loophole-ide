/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

/**
 * agentRunner - runs agents for the agent manager.
 *
 * One agent is one CLI session pinned to one directory. The CLI owns the agent loop,
 * so running several agents at once is just several sessions streaming over the same
 * server: each turn goes through `sendLLMMessage` with its own session id, and each
 * keeps its own request id so Stop only stops that agent.
 *
 * Worktrees are created by the CLI (`/api/worktree`), which runs the project's setup
 * script and records the checkout, so a worktree agent starts in a ready directory.
 */

import type { ILLMMessageService } from '../../../../common/sendLLMMessageService.js';
import type { ILoopholeCliService } from '../../../../common/loopholeCliService.js';
import type { CliPermissionRequest, CliToolState } from '../../../../common/sendLLMMessageTypes.js';
import type { LoopholeCliSessionMessage } from '../../../../common/loopholeCliTypes.js';
import { agentManagerStore, type AgentMessage, type AgentSession, type AgentToolRow } from './agentManagerStore.js';

type Accessor = { get: (service: 'ILLMMessageService' | 'ILoopholeCliService' | 'IWorkspaceContextService' | 'IConfigurationService') => any };

const services = (accessor: Accessor) => ({
	llm: accessor.get('ILLMMessageService') as ILLMMessageService,
	cli: accessor.get('ILoopholeCliService') as ILoopholeCliService,
});

/** Request id of the turn each agent is running, so Stop can abort exactly that turn. */
const runningRequests = new Map<string, string>();

export const workspaceRoot = (accessor: Accessor): string =>
	(accessor.get('IWorkspaceContextService') as { getWorkspace: () => { folders: { uri: { fsPath: string } }[] } })
		.getWorkspace().folders[0]?.uri.fsPath ?? '';

const newId = (): string => `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

const slug = (s: string): string =>
	s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'agent'

const titleFromPrompt = (prompt: string): string => {
	const first = prompt.trim().split('\n')[0] ?? ''
	return first.length > 48 ? `${first.slice(0, 48)}...` : first || 'New agent'
}

// ---- project ----

/** The CLI's project id for the workspace; needed for worktrees. */
export const ensureProject = async (accessor: Accessor): Promise<string> => {
	const known = agentManagerStore.get().projectID
	if (known) return known
	const { cli } = services(accessor)
	const root = workspaceRoot(accessor)
	if (!root) throw new Error('Open a folder first.')
	const location = await cli.locationInfo(root)
	agentManagerStore.set({ projectID: location.project.id, rootDir: root })
	return location.project.id
}

// ---- starting agents ----

export interface StartAgentArgs {
	prompt: string
	/** "providerID/modelID" or '' for the default. */
	model: string
	/** Work in an isolated worktree instead of the workspace folder. */
	worktree: boolean
	/** Optional branch / worktree name. */
	name?: string
	autoApprove: boolean
}

/** Creates one agent (and its worktree when asked) and starts its first turn. */
export const startAgent = async (accessor: Accessor, args: StartAgentArgs): Promise<string> => {
	const { cli } = services(accessor)
	const root = workspaceRoot(accessor)
	if (!root) throw new Error('Open a folder first.')

	let directory = root
	let location = 'local'
	if (args.worktree) {
		const projectID = await ensureProject(accessor)
		const wt = await cli.worktreeCreate({ projectID, name: slug(args.name || args.prompt) })
		directory = wt.directory
		location = baseName(wt.directory)
	}

	const session: AgentSession = {
		id: newId(),
		title: args.name?.trim() || titleFromPrompt(args.prompt),
		directory,
		isWorktree: args.worktree,
		location,
		model: args.model,
		autoApprove: args.autoApprove,
		status: 'idle',
		messages: [],
		permissions: [],
		createdAt: Date.now(),
		hydrated: true,
	}
	agentManagerStore.add(session)
	await sendPrompt(accessor, session.id, args.prompt)
	return session.id
}

/** Starts the same prompt in several agents at once (one worktree each). */
export const startAgentsInParallel = async (accessor: Accessor, args: Omit<StartAgentArgs, 'model' | 'worktree'> & { models: string[] }): Promise<void> => {
	const results = await Promise.allSettled(args.models.map((model, i) =>
		startAgent(accessor, {
			prompt: args.prompt,
			model,
			worktree: true,
			name: args.name ? `${args.name}-${i + 1}` : undefined,
			autoApprove: args.autoApprove,
		})))
	const failed = results.find(r => r.status === 'rejected') as PromiseRejectedResult | undefined
	if (failed) throw failed.reason instanceof Error ? failed.reason : new Error(String(failed.reason))
}

// ---- turns ----

const ensureCliSession = async (accessor: Accessor, id: string): Promise<string> => {
	const current = agentManagerStore.get().sessions.find(s => s.id === id)
	if (!current) throw new Error('Agent not found.')
	if (current.cliSessionId) return current.cliSessionId
	const { cli } = services(accessor)
	const slash = current.model.indexOf('/')
	const created = await cli.createSession({
		title: current.title,
		location: { directory: current.directory },
		...(slash > 0 ? { model: { providerID: current.model.slice(0, slash), id: current.model.slice(slash + 1) } } : {}),
	})
	agentManagerStore.update(id, s => ({ ...s, cliSessionId: created.id }))
	return created.id
}

const toolTitle = (tool: CliToolState): string => {
	const input = tool.input ?? {}
	const target = (input.filePath ?? input.path ?? input.pattern ?? input.command ?? input.url) as unknown
	if (typeof target !== 'string' || !target) return tool.name
	const shown = tool.name.toLowerCase() === 'bash' ? target : baseName(target)
	return `${tool.name} ${shown}`.slice(0, 90)
}

const toToolRow = (tool: CliToolState): AgentToolRow => ({
	id: tool.id,
	name: tool.name,
	title: toolTitle(tool),
	status: tool.status === 'error' ? 'error' : tool.status === 'done' ? 'success' : 'running',
})

const isEditOrCommand = (action: string): boolean => {
	const a = action.toLowerCase()
	return a === 'edit' || a === 'write' || a === 'patch' || a === 'apply_patch' || a === 'multiedit' || a === 'multi_edit' || a === 'delete'
		|| a === 'bash' || a === 'shell' || a === 'command' || a === 'run'
}

export const sendPrompt = async (accessor: Accessor, id: string, text: string): Promise<void> => {
	const { llm, cli } = services(accessor)
	const agent = agentManagerStore.get().sessions.find(s => s.id === id)
	if (!agent || agent.status === 'running') return

	agentManagerStore.addUserMessage(id, text)
	agentManagerStore.update(id, s => ({ ...s, status: 'running', error: undefined }))

	let cliSessionId: string
	try {
		cliSessionId = await ensureCliSession(accessor, id)
	} catch (e) {
		agentManagerStore.update(id, s => ({ ...s, status: 'error', error: e instanceof Error ? e.message : String(e) }))
		return
	}

	const finish = (error?: string) => {
		runningRequests.delete(id)
		agentManagerStore.update(id, s => ({ ...s, status: error ? 'error' : 'idle', error, permissions: [] }))
	}

	const handlePermission = (permission: CliPermissionRequest) => {
		const current = agentManagerStore.get().sessions.find(s => s.id === id)
		const reply = (decision: 'once' | 'reject') => cli.permissionReply(permission.sessionID, permission.id, decision).catch(() => { /* the turn may already be over */ })
		if (current?.autoApprove || !isEditOrCommand(permission.action)) {
			void reply('once')
			return
		}
		agentManagerStore.addPermission(id, { id: permission.id, sessionID: permission.sessionID, action: permission.action, resources: permission.resources, message: permission.message })
	}

	const requestId = llm.sendLLMMessage({
		messagesType: 'chatMessages',
		messages: [{ role: 'user', content: text }],
		separateSystemMessage: undefined,
		chatMode: 'agent',
		modelSelection: null,
		modelSelectionOptions: undefined,
		overridesOfModel: undefined,
		cliSessionId,
		...(agent.model ? { cliModel: agent.model } : {}),
		logging: { loggingName: `agent-manager-${id}` },
		onText: ({ fullText }) => agentManagerStore.setAssistantText(id, fullText),
		onTool: ({ tools }) => agentManagerStore.setTools(id, tools.map(toToolRow)),
		onPermission: ({ permission }) => handlePermission(permission),
		onUsage: ({ usage }) => agentManagerStore.update(id, s => ({ ...s, cost: usage.cost })),
		onFinalMessage: ({ fullText }) => {
			agentManagerStore.setAssistantText(id, fullText)
			finish()
		},
		onError: ({ message }) => finish(message),
		onAbort: () => { runningRequests.delete(id) },
	})
	if (requestId) runningRequests.set(id, requestId)
}

export const stopAgent = (accessor: Accessor, id: string): void => {
	const { llm } = services(accessor)
	// aborting also asks the CLI to interrupt the session's turn
	const requestId = runningRequests.get(id)
	if (requestId) llm.abort(requestId)
	runningRequests.delete(id)
	agentManagerStore.update(id, s => ({ ...s, status: 'idle', permissions: [] }))
}

export const answerPermission = async (accessor: Accessor, id: string, permissionId: string, approve: boolean): Promise<void> => {
	const { cli } = services(accessor)
	const agent = agentManagerStore.get().sessions.find(s => s.id === id)
	const permission = agent?.permissions.find(p => p.id === permissionId)
	if (!permission) return
	agentManagerStore.removePermission(id, permissionId)
	await cli.permissionReply(permission.sessionID, permission.id, approve ? 'once' : 'reject',
		approve ? undefined : 'The user rejected this. Do not retry it. Find another way to make progress, or explain what you need.').catch(() => { })
}

// ---- cleanup ----

export const removeAgent = async (accessor: Accessor, id: string, opts: { deleteWorktree: boolean }): Promise<void> => {
	const { cli } = services(accessor)
	const agent = agentManagerStore.get().sessions.find(s => s.id === id)
	if (!agent) return
	if (agent.status === 'running') stopAgent(accessor, id)
	if (opts.deleteWorktree && agent.isWorktree) {
		const projectID = await ensureProject(accessor)
		await cli.worktreeRemove({ projectID, directory: agent.directory, force: true })
	}
	if (agent.cliSessionId) await cli.deleteSession(agent.cliSessionId).catch(() => { })
	agentManagerStore.remove(id)
}

// ---- transcript of a restored agent ----

const partText = (part: { type?: string; text?: string }): string => part.type === 'text' && typeof part.text === 'string' ? part.text : ''

const mapHistory = (items: LoopholeCliSessionMessage[]): AgentMessage[] => {
	const out: AgentMessage[] = []
	for (const m of items) {
		if (m.type === 'user') {
			const text = typeof m.text === 'string' ? m.text : (m.content ?? []).map(partText).join('')
			if (text) out.push({ id: m.id, role: 'user', text, tools: [] })
		} else if (m.type === 'assistant') {
			const content = m.content ?? []
			const text = content.map(partText).join('')
			const tools: AgentToolRow[] = content
				.filter(c => c.type === 'tool' && typeof c.id === 'string' && typeof c.name === 'string')
				.map(c => ({
					id: c.id as string,
					name: c.name as string,
					title: toolTitle({ id: c.id as string, name: c.name as string, status: 'done', input: c.state?.input }),
					status: c.state?.status === 'error' ? 'error' : c.state?.status === 'running' ? 'running' : 'success',
				}))
			if (text || tools.length) out.push({ id: m.id, role: 'assistant', text, tools })
		}
	}
	return out
}

/** Loads a restored agent's transcript from its CLI session (once). */
export const hydrateAgent = async (accessor: Accessor, id: string): Promise<void> => {
	const agent = agentManagerStore.get().sessions.find(s => s.id === id)
	if (!agent || agent.hydrated || !agent.cliSessionId) return
	agentManagerStore.update(id, s => ({ ...s, hydrated: true }))
	try {
		const { cli } = services(accessor)
		const items = await cli.sessionMessages(agent.cliSessionId, { limit: 200, order: 'asc' })
		agentManagerStore.update(id, s => s.messages.length ? s : { ...s, messages: mapHistory(items) })
	} catch {
		// the session may have been deleted from the CLI; the tab simply starts empty
	}
}
