/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

import React, { useEffect, useState } from 'react';
import { useAccessor } from '../util/services.js';
import { startAgent, startAgentsInParallel } from './agentRunner.js';

type ModelOption = { ref: string; label: string }

export const NewAgentDialog = ({ onClose }: { onClose: () => void }) => {
	const accessor = useAccessor()
	const [prompt, setPrompt] = useState('')
	const [name, setName] = useState('')
	const [worktree, setWorktree] = useState(true)
	const [autoApprove, setAutoApprove] = useState(false)
	const [models, setModels] = useState<ModelOption[]>([])
	// '' stands for the CLI default model
	const [picked, setPicked] = useState<string[]>([''])
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	useEffect(() => {
		let cancelled = false
		accessor.get('ILoopholeCliService').models()
			.then(list => {
				if (cancelled) return
				setModels(list.map(m => ({ ref: `${m.providerID}/${m.modelID}`, label: m.name ?? m.modelID })))
			})
			.catch(() => { /* the default model still works */ })
		return () => { cancelled = true }
	// the accessor object is new on every render, so the effect must not depend on it
	}, [])

	const parallel = picked.length > 1
	const canStart = prompt.trim().length > 0 && picked.length > 0 && !busy

	const toggle = (ref: string) => setPicked(prev => prev.includes(ref) ? prev.filter(x => x !== ref) : [...prev, ref])

	const start = async () => {
		if (!canStart) return
		setBusy(true)
		setError(null)
		try {
			if (parallel) {
				await startAgentsInParallel(accessor, { prompt: prompt.trim(), models: picked, name: name.trim() || undefined, autoApprove })
			} else {
				await startAgent(accessor, { prompt: prompt.trim(), model: picked[0], worktree, name: name.trim() || undefined, autoApprove })
			}
			onClose()
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
			setBusy(false)
		}
	}

	return (
		<div className='absolute inset-0 z-50 flex items-center justify-center bg-black/50' onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
			<div className='w-[560px] max-w-[92%] max-h-[90%] overflow-auto rounded-lg border border-loophole-border-3 bg-loophole-bg-2 p-4 flex flex-col gap-3 text-loophole-fg-1'>
				<div className='text-base font-medium'>New agent</div>

				<textarea
					autoFocus
					className='w-full min-h-[110px] resize-y rounded-md border border-loophole-border-3 bg-loophole-bg-1 p-2 text-sm outline-none focus:border-loophole-border-1'
					placeholder='What should the agent do?'
					value={prompt}
					onChange={e => setPrompt(e.target.value)}
					onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void start() } }}
				/>

				<input
					className='w-full rounded-md border border-loophole-border-3 bg-loophole-bg-1 px-2 py-1.5 text-sm outline-none focus:border-loophole-border-1'
					placeholder='Name (optional)'
					value={name}
					onChange={e => setName(e.target.value)}
				/>

				<div className='flex gap-2 text-sm'>
					<button
						className={`px-3 py-1 rounded-md border ${(!worktree && !parallel) ? 'border-loophole-border-1 bg-loophole-bg-3' : 'border-loophole-border-3 text-loophole-fg-3'} ${parallel ? 'opacity-50 cursor-not-allowed' : ''}`}
						disabled={parallel}
						onClick={() => setWorktree(false)}
					>Local</button>
					<button
						className={`px-3 py-1 rounded-md border ${(worktree || parallel) ? 'border-loophole-border-1 bg-loophole-bg-3' : 'border-loophole-border-3 text-loophole-fg-3'}`}
						onClick={() => setWorktree(true)}
					>Worktree</button>
					<span className='text-xs text-loophole-fg-4 self-center'>
						{parallel ? 'Each selected model runs in its own worktree.' : worktree ? 'Runs on its own branch, so your files stay untouched.' : 'Edits the open folder directly.'}
					</span>
				</div>

				<div className='flex flex-col gap-1'>
					<div className='text-xs text-loophole-fg-3'>Models (pick several to run the same task in parallel)</div>
					<div className='max-h-[160px] overflow-auto rounded-md border border-loophole-border-3 bg-loophole-bg-1'>
						<label className='flex items-center gap-2 px-2 py-1 text-sm cursor-pointer hover:bg-loophole-bg-2-hover'>
							<input type='checkbox' checked={picked.includes('')} onChange={() => toggle('')} />
							<span>Default model</span>
						</label>
						{models.map(m => (
							<label key={m.ref} className='flex items-center gap-2 px-2 py-1 text-sm cursor-pointer hover:bg-loophole-bg-2-hover'>
								<input type='checkbox' checked={picked.includes(m.ref)} onChange={() => toggle(m.ref)} />
								<span className='truncate'>{m.label}</span>
								<span className='text-xs text-loophole-fg-4 truncate'>{m.ref}</span>
							</label>
						))}
					</div>
				</div>

				<label className='flex items-center gap-2 text-sm cursor-pointer'>
					<input type='checkbox' checked={autoApprove} onChange={e => setAutoApprove(e.target.checked)} />
					<span>Approve edits and commands automatically</span>
				</label>

				{error && <div className='text-sm text-red-400 whitespace-pre-wrap'>{error}</div>}

				<div className='flex justify-end gap-2'>
					<button className='px-3 py-1.5 rounded-md border border-loophole-border-3 text-sm' disabled={busy} onClick={onClose}>Cancel</button>
					<button
						className={`px-3 py-1.5 rounded-md text-sm bg-loophole-bg-3 border border-loophole-border-1 ${canStart ? '' : 'opacity-50 cursor-not-allowed'}`}
						disabled={!canStart}
						onClick={() => void start()}
					>{busy ? 'Starting...' : parallel ? `Start ${picked.length} agents` : 'Start'}</button>
				</div>
			</div>
		</div>
	)
}
