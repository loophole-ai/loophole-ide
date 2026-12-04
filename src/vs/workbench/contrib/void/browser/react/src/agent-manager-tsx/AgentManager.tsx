/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

import React, { useEffect, useRef, useState } from 'react';
import '../styles.css';
import { useAccessor, useIsDark } from '../util/services.js';
import { ChatMarkdownRender } from '../markdown/ChatMarkdownRender.js';
import { StorageScope, StorageTarget } from '../../../../../../../platform/storage/common/storage.js';
import {
	agentManagerStore, restoreSessions, serializeSessions, STORAGE_KEY_AGENTS, useAgentManager,
	type AgentSession, type AgentStatus,
} from './agentManagerStore.js';
import { answerPermission, hydrateAgent, removeAgent, sendPrompt, stopAgent, workspaceRoot } from './agentRunner.js';
import { NewAgentDialog } from './NewAgentDialog.js';

const STATUS_DOT: Record<AgentStatus, string> = {
	idle: 'bg-loophole-fg-4',
	running: 'bg-yellow-400 animate-pulse',
	error: 'bg-red-400',
}

let restored = false

// ---- sidebar ----

const AgentRow = ({ agent, active, onOpen, onRemove }: { agent: AgentSession; active: boolean; onOpen: () => void; onRemove: () => void }) => (
	<div
		className={`group flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer ${active ? 'bg-loophole-bg-3' : 'hover:bg-loophole-bg-2-hover'}`}
		onClick={onOpen}
	>
		<span className={`w-2 h-2 rounded-full flex-shrink-0 ${agent.permissions.length ? 'bg-orange-400' : STATUS_DOT[agent.status]}`} />
		<div className='flex flex-col min-w-0 flex-1'>
			<span className='truncate text-sm text-loophole-fg-1'>{agent.title}</span>
			<span className='truncate text-xs text-loophole-fg-4'>
				{agent.location}{agent.model ? ` - ${agent.model.split('/').pop()}` : ''}{agent.cost ? ` - $${agent.cost.toFixed(2)}` : ''}
			</span>
		</div>
		<button
			className='opacity-0 group-hover:opacity-100 text-loophole-fg-3 hover:text-loophole-fg-1 text-xs px-1'
			title='Remove'
			onClick={e => { e.stopPropagation(); onRemove() }}
		>x</button>
	</div>
)

const SectionTitle = ({ children }: { children: React.ReactNode }) => (
	<div className='px-2 pt-3 pb-1 text-xs uppercase tracking-wide text-loophole-fg-4'>{children}</div>
)

// ---- conversation ----

const ToolRows = ({ agent, index }: { agent: AgentSession; index: number }) => {
	const tools = agent.messages[index].tools
	if (!tools.length) return null
	return (
		<div className='flex flex-col gap-1 mt-1'>
			{tools.map(t => (
				<div key={t.id} className='flex items-center gap-2 text-xs text-loophole-fg-3 border border-loophole-border-3 rounded px-2 py-1'>
					<span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${t.status === 'running' ? 'bg-yellow-400 animate-pulse' : t.status === 'error' ? 'bg-red-400' : 'bg-green-400'}`} />
					<span className='truncate'>{t.title}</span>
				</div>
			))}
		</div>
	)
}

const Conversation = ({ agent }: { agent: AgentSession }) => {
	const endRef = useRef<HTMLDivElement>(null)
	const last = agent.messages[agent.messages.length - 1]
	useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [agent.messages.length, last?.text, last?.tools.length])

	if (!agent.messages.length) {
		return <div className='flex-1 flex items-center justify-center text-sm text-loophole-fg-4'>No messages yet.</div>
	}

	return (
		<div className='flex-1 overflow-auto px-4 py-3 flex flex-col gap-4 select-text'>
			{agent.messages.map((m, i) => (
				m.role === 'user' ? (
					<div key={m.id} className='self-end max-w-[85%] rounded-lg bg-loophole-bg-3 px-3 py-2 text-sm whitespace-pre-wrap text-loophole-fg-1'>{m.text}</div>
				) : (
					<div key={m.id} className='max-w-full text-sm text-loophole-fg-1'>
						{m.text
							? <ChatMarkdownRender string={m.text} chatMessageLocation={undefined} />
							: (agent.status === 'running' && i === agent.messages.length - 1 && !m.tools.length
								? <span className='text-loophole-fg-4'>Working...</span> : null)}
						<ToolRows agent={agent} index={i} />
					</div>
				)
			))}
			{agent.error && <div className='text-sm text-red-400 whitespace-pre-wrap'>{agent.error}</div>}
			<div ref={endRef} />
		</div>
	)
}

const PermissionBar = ({ agent }: { agent: AgentSession }) => {
	const accessor = useAccessor()
	if (!agent.permissions.length) return null
	return (
		<div className='flex flex-col gap-1 px-4 pb-2'>
			{agent.permissions.map(p => {
				const target = p.resources[0]?.split(/[\\/]/).pop() ?? ''
				return (
					<div key={p.id} className='flex items-center gap-2 rounded-md border border-orange-400/40 px-3 py-2 text-sm'>
						<span className='flex-1 truncate text-loophole-fg-1'>{p.action}{target ? ` ${target}` : ''}</span>
						<button className='px-2 py-0.5 rounded border border-loophole-border-1 bg-loophole-bg-3 text-xs' onClick={() => void answerPermission(accessor, agent.id, p.id, true)}>Allow</button>
						<button className='px-2 py-0.5 rounded border border-loophole-border-3 text-xs text-loophole-fg-3' onClick={() => void answerPermission(accessor, agent.id, p.id, false)}>Reject</button>
					</div>
				)
			})}
		</div>
	)
}

const Composer = ({ agent }: { agent: AgentSession }) => {
	const accessor = useAccessor()
	const [text, setText] = useState('')
	const running = agent.status === 'running'

	const send = () => {
		const value = text.trim()
		if (!value || running) return
		setText('')
		void sendPrompt(accessor, agent.id, value)
	}

	return (
		<div className='border-t border-loophole-border-3 p-3 flex flex-col gap-2'>
			<textarea
				className='w-full min-h-[64px] max-h-[200px] resize-y rounded-md border border-loophole-border-3 bg-loophole-bg-1 p-2 text-sm outline-none focus:border-loophole-border-1'
				placeholder={running ? 'Working... stop the agent to send something else.' : 'Message this agent'}
				value={text}
				onChange={e => setText(e.target.value)}
				onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
			/>
			<div className='flex items-center gap-3 text-xs text-loophole-fg-3'>
				<label className='flex items-center gap-1 cursor-pointer'>
					<input type='checkbox' checked={agent.autoApprove} onChange={e => agentManagerStore.update(agent.id, s => ({ ...s, autoApprove: e.target.checked }))} />
					<span>Auto-approve</span>
				</label>
				<span className='truncate flex-1' title={agent.directory}>{agent.directory}</span>
				{running
					? <button className='px-3 py-1 rounded-md border border-loophole-border-1 text-sm text-loophole-fg-1' onClick={() => stopAgent(accessor, agent.id)}>Stop</button>
					: <button className={`px-3 py-1 rounded-md border border-loophole-border-1 bg-loophole-bg-3 text-sm text-loophole-fg-1 ${text.trim() ? '' : 'opacity-50'}`} onClick={send}>Send</button>}
			</div>
		</div>
	)
}

// ---- tabs ----

const TabBar = ({ onNew }: { onNew: () => void }) => {
	const { sessions, openIds, activeId } = useAgentManager()
	return (
		<div className='flex items-center border-b border-loophole-border-3 overflow-x-auto flex-shrink-0'>
			{openIds.map(id => {
				const s = sessions.find(x => x.id === id)
				if (!s) return null
				return (
					<div
						key={id}
						className={`group flex items-center gap-2 px-3 py-2 text-sm cursor-pointer border-r border-loophole-border-3 max-w-[220px] ${id === activeId ? 'bg-loophole-bg-2 text-loophole-fg-1' : 'text-loophole-fg-3 hover:bg-loophole-bg-2-hover'}`}
						onClick={() => agentManagerStore.open(id)}
					>
						<span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${STATUS_DOT[s.status]}`} />
						<span className='truncate'>{s.title}</span>
						<button className='text-loophole-fg-4 hover:text-loophole-fg-1' onClick={e => { e.stopPropagation(); agentManagerStore.closeTab(id) }}>x</button>
					</div>
				)
			})}
			<button className='px-3 py-2 text-sm text-loophole-fg-3 hover:text-loophole-fg-1' title='New agent' onClick={onNew}>+</button>
		</div>
	)
}

// ---- page ----

export const AgentManager = () => {
	const accessor = useAccessor()
	const isDark = useIsDark()
	const state = useAgentManager()
	const [showNew, setShowNew] = useState(false)
	const [confirmRemove, setConfirmRemove] = useState<AgentSession | null>(null)
	const [removeError, setRemoveError] = useState<string | null>(null)

	// restore saved tabs once, make sure the CLI is running, and save changes
	useEffect(() => {
		const storage = accessor.get('IStorageService')
		if (!restored) {
			restored = true
			restoreSessions(storage.get(STORAGE_KEY_AGENTS, StorageScope.WORKSPACE))
		}
		agentManagerStore.set({ rootDir: workspaceRoot(accessor) })

		const cli = accessor.get('ILoopholeCliService')
		cli.status().then(st => { if (st.status !== 'connected' && st.status !== 'starting') void cli.connect() }).catch(() => { })

		let timer: ReturnType<typeof setTimeout> | undefined
		const unsubscribe = agentManagerStore.subscribe(() => {
			clearTimeout(timer)
			timer = setTimeout(() => storage.store(STORAGE_KEY_AGENTS, serializeSessions(), StorageScope.WORKSPACE, StorageTarget.MACHINE), 400)
		})
		return () => { unsubscribe(); clearTimeout(timer) }
	// the accessor object is new on every render, so these effects must not depend on it
	}, [])

	const active = state.sessions.find(s => s.id === state.activeId)
	useEffect(() => { if (active) void hydrateAgent(accessor, active.id) }, [active?.id])

	const local = state.sessions.filter(s => !s.isWorktree)
	const worktrees = state.sessions.filter(s => s.isWorktree)
	const runningCount = state.sessions.filter(s => s.status === 'running').length

	const doRemove = async (deleteWorktree: boolean) => {
		if (!confirmRemove) return
		setRemoveError(null)
		try {
			await removeAgent(accessor, confirmRemove.id, { deleteWorktree })
			setConfirmRemove(null)
		} catch (e) {
			setRemoveError(e instanceof Error ? e.message : String(e))
		}
	}

	const onRemove = (s: AgentSession) => {
		if (s.isWorktree) { setRemoveError(null); setConfirmRemove(s) }
		else void removeAgent(accessor, s.id, { deleteWorktree: false })
	}

	return (
		<div className={`@@loophole-scope ${isDark ? 'dark' : ''}`} style={{ width: '100%', height: '100%' }}>
		<div className='relative flex w-full h-full text-loophole-fg-1 bg-loophole-bg-1'>
			{/* sidebar */}
			{!state.sidebarCollapsed && (
				<div className='w-[260px] flex-shrink-0 flex flex-col border-r border-loophole-border-3 bg-loophole-bg-2 p-2 overflow-auto'>
					<div className='flex items-center justify-between px-2 py-1'>
						<span className='text-sm font-medium'>Agents{runningCount ? ` (${runningCount} running)` : ''}</span>
						<button className='px-2 py-0.5 rounded border border-loophole-border-3 text-xs hover:bg-loophole-bg-2-hover' onClick={() => setShowNew(true)}>New</button>
					</div>
					{state.sessions.length === 0 && <div className='px-2 py-4 text-sm text-loophole-fg-4'>No agents yet. Start one, or start several to work in parallel.</div>}
					{worktrees.length > 0 && <SectionTitle>Worktrees</SectionTitle>}
					{worktrees.map(s => <AgentRow key={s.id} agent={s} active={s.id === state.activeId} onOpen={() => agentManagerStore.open(s.id)} onRemove={() => onRemove(s)} />)}
					{local.length > 0 && <SectionTitle>Local</SectionTitle>}
					{local.map(s => <AgentRow key={s.id} agent={s} active={s.id === state.activeId} onOpen={() => agentManagerStore.open(s.id)} onRemove={() => onRemove(s)} />)}
				</div>
			)}

			{/* detail */}
			<div className='flex flex-col flex-1 min-w-0'>
				<div className='flex items-center flex-shrink-0'>
					<button
						className='px-3 py-2 text-loophole-fg-3 hover:text-loophole-fg-1 text-sm border-b border-loophole-border-3'
						title={state.sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
						onClick={() => agentManagerStore.set({ sidebarCollapsed: !state.sidebarCollapsed })}
					>{state.sidebarCollapsed ? '>' : '<'}</button>
					<div className='flex-1 min-w-0'><TabBar onNew={() => setShowNew(true)} /></div>
				</div>

				{active ? (
					<>
						<Conversation agent={active} />
						<PermissionBar agent={active} />
						<Composer agent={active} key={active.id} />
					</>
				) : (
					<div className='flex-1 flex flex-col items-center justify-center gap-3 text-sm text-loophole-fg-4'>
						<div>Run several agents at the same time, each in its own worktree.</div>
						<button className='px-3 py-1.5 rounded-md border border-loophole-border-1 bg-loophole-bg-3 text-loophole-fg-1' onClick={() => setShowNew(true)}>New agent</button>
					</div>
				)}
			</div>

			{showNew && <NewAgentDialog onClose={() => setShowNew(false)} />}

			{confirmRemove && (
				<div className='absolute inset-0 z-50 flex items-center justify-center bg-black/50'>
					<div className='w-[420px] max-w-[92%] rounded-lg border border-loophole-border-3 bg-loophole-bg-2 p-4 flex flex-col gap-3'>
						<div className='text-base font-medium'>Remove "{confirmRemove.title}"?</div>
						<div className='text-sm text-loophole-fg-3'>This agent works in its own worktree. You can keep the worktree and its changes, or delete both.</div>
						{removeError && <div className='text-sm text-red-400 whitespace-pre-wrap'>{removeError}</div>}
						<div className='flex justify-end gap-2'>
							<button className='px-3 py-1.5 rounded-md border border-loophole-border-3 text-sm' onClick={() => setConfirmRemove(null)}>Cancel</button>
							<button className='px-3 py-1.5 rounded-md border border-loophole-border-3 text-sm' onClick={() => void doRemove(false)}>Keep worktree</button>
							<button className='px-3 py-1.5 rounded-md border border-red-400/60 text-sm text-red-300' onClick={() => void doRemove(true)}>Delete worktree</button>
						</div>
					</div>
				</div>
			)}
		</div>
		</div>
	)
}
