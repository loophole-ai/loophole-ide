/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useAccessor } from '../../util/services.js'
import { VoidButtonBgDarken } from '../../util/inputs.js'
import { EXPERTS, type ExpertDef } from '../../expert-canvas-tsx/expertDefs.js'
import { expertsCustomSettingId, hasExpertCustomization, type ExpertCustomization, type ExpertSkill } from '../../expert-canvas-tsx/expertCustomization.js'
import { LoopholeExpertsAutoApproveSettingId, LoopholeExpertsDisabledSettingId, LoopholeExpertsModelsSettingId } from './cliSettingIds.js'
import { CliModelSelect, useCliModels, useEnabledCliModels, visibleCliModels } from './CliModelSelect.js'
import { SettingsList, SettingsNote, SettingsRow, SettingsSection, SettingsSlider } from './CliSettingsRows.js'

const INHERIT_LABEL = 'Same as Chat'

const newId = () => `skill-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Re-renders when any `loophole.experts.*` setting changes. */
const useExpertsConfigVersion = (): number => {
	const configService = useAccessor().get('IConfigurationService')
	const [version, setVersion] = useState(0)
	useEffect(() => {
		const disposable = configService.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration('loophole.experts')) setVersion((v) => v + 1)
		})
		return () => disposable.dispose()
	}, [configService])
	return version
}

/** A patch, or a function that builds one from the latest saved value (so a stale render can never undo another edit). */
type CustomChange = Partial<ExpertCustomization> | ((current: ExpertCustomization) => Partial<ExpertCustomization>)

/**
 * Per-expert prompt, rules and skills. A ref holds the latest value so two edits in a row
 * never overwrite each other while the settings file is still being written.
 */
const useExpertsCustom = () => {
	const configService = useAccessor().get('IConfigurationService')
	const read = useCallback(
		() => configService.getValue<Record<string, ExpertCustomization>>(expertsCustomSettingId) ?? {},
		[configService],
	)
	const [custom, setCustom] = useState(read)
	const latest = useRef(custom)

	useEffect(() => {
		const disposable = configService.onDidChangeConfiguration((event) => {
			if (!event.affectsConfiguration(expertsCustomSettingId)) return
			latest.current = read()
			setCustom(latest.current)
		})
		return () => disposable.dispose()
	}, [configService, read])

	const update = useCallback((expertId: string, change: CustomChange) => {
		const current = latest.current[expertId] ?? {}
		const merged = { ...current, ...(typeof change === 'function' ? change(current) : change) }
		const next = { ...latest.current }
		if (hasExpertCustomization(merged) || merged.replacePrompt) next[expertId] = merged
		else delete next[expertId]
		latest.current = next
		setCustom(next)
		Promise.resolve(configService.updateValue(expertsCustomSettingId, next)).catch((err) => {
			console.error('[ExpertsTab] could not save expert settings', err)
		})
	}, [configService])

	return { custom, update }
}

/**
 * A text box that keeps what you type locally and saves a moment after you stop,
 * when it loses focus, and when it unmounts, so typing never writes the settings file per keystroke.
 */
const DraftText = ({ value, onCommit, placeholder, rows = 4, singleLine = false }: {
	value: string
	onCommit: (text: string) => void
	placeholder?: string
	rows?: number
	singleLine?: boolean
}) => {
	const [draft, setDraft] = useState(value)
	const draftRef = useRef(value)
	const lastCommitted = useRef(value)
	const focused = useRef(false)
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
	const commitRef = useRef(onCommit)
	commitRef.current = onCommit

	const commit = useCallback((text: string) => {
		if (text === lastCommitted.current) return
		lastCommitted.current = text
		commitRef.current(text)
	}, [])

	// Follow outside changes (settings.json edits, reset) unless the user is typing.
	useEffect(() => {
		lastCommitted.current = value
		if (!focused.current) {
			draftRef.current = value
			setDraft(value)
		}
	}, [value])

	useEffect(() => () => {
		clearTimeout(timer.current)
		commit(draftRef.current)
	}, [commit])

	return <textarea
		className={`w-full text-[13px] text-loophole-fg-1 bg-loophole-bg-2 border border-loophole-border-2 rounded-md p-2 outline-none focus:border-loophole-border-1 placeholder:text-loophole-fg-4 ${singleLine ? 'resize-none' : 'resize-y'}`}
		rows={rows}
		value={draft}
		placeholder={placeholder}
		spellCheck={false}
		onFocus={() => { focused.current = true }}
		onChange={(e) => {
			const text = singleLine ? e.target.value.replace(/\n/g, ' ') : e.target.value
			draftRef.current = text
			setDraft(text)
			clearTimeout(timer.current)
			timer.current = setTimeout(() => commit(text), 600)
		}}
		onKeyDown={(e) => { if (singleLine && e.key === 'Enter') e.preventDefault() }}
		onBlur={() => {
			focused.current = false
			clearTimeout(timer.current)
			commit(draftRef.current)
		}}
	/>
}

const FieldHeading = ({ title, description }: { title: string, description: string }) =>
	<div className='mb-2'>
		<div className='text-[15px] text-loophole-fg-1'>{title}</div>
		<div className='text-[13px] text-loophole-fg-3 mt-0.5'>{description}</div>
	</div>

const RemoveButton = ({ label, onClick }: { label: string, onClick: () => void }) =>
	<button
		type='button'
		aria-label={label}
		title={label}
		onClick={onClick}
		className='shrink-0 w-6 h-6 flex items-center justify-center rounded text-loophole-fg-3 hover:text-loophole-fg-1 hover:bg-black/10 dark:hover:bg-white/10'
	>
		<svg width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round'>
			<path d='M18 6 6 18M6 6l12 12' />
		</svg>
	</button>

const summaryOf = (c: ExpertCustomization): string => {
	const bits: string[] = []
	if (c.prompt?.trim()) bits.push(c.replacePrompt ? 'custom prompt (replaces default)' : 'custom prompt')
	if (c.rules?.length) bits.push(`${c.rules.length} rule${c.rules.length === 1 ? '' : 's'}`)
	if (c.skills?.length) bits.push(`${c.skills.length} skill${c.skills.length === 1 ? '' : 's'}`)
	return bits.join(' · ')
}

const ExpertCustomizer = ({ expert, custom, update }: {
	expert: ExpertDef
	custom: ExpertCustomization
	update: (change: CustomChange) => void
}) => {
	const rules = custom.rules ?? []
	const skills = custom.skills ?? []
	const replace = !!custom.replacePrompt

	const setRule = (index: number, text: string) => update((c) => ({ rules: (c.rules ?? []).map((r, i) => i === index ? text : r) }))
	const removeRule = (index: number) => update((c) => ({ rules: (c.rules ?? []).filter((_, i) => i !== index) }))
	const addRule = () => update((c) => ({ rules: [...(c.rules ?? []), ''] }))
	const setSkill = (id: string, patch: Partial<ExpertSkill>) => update((c) => ({ skills: (c.skills ?? []).map((s) => s.id === id ? { ...s, ...patch } : s) }))
	const removeSkill = (id: string) => update((c) => ({ skills: (c.skills ?? []).filter((s) => s.id !== id) }))
	const addSkill = () => update((c) => ({ skills: [...(c.skills ?? []), { id: newId(), name: '', instructions: '', enabled: true }] }))

	return <div className='flex flex-col gap-6 px-4 py-4 border-t border-loophole-border-2'>
		{/* Prompt */}
		<div>
			<FieldHeading
				title='Prompt'
				description={`Your own instructions for ${expert.name}. Added after the built-in ${expert.role} prompt unless you replace it below.`}
			/>
			<DraftText
				rows={5}
				value={custom.prompt ?? ''}
				placeholder={`e.g. Always use TypeScript strict mode. Prefer small, pure functions.`}
				onCommit={(text) => update({ prompt: text })}
			/>
			<div className='flex items-center gap-2 mt-2'>
				<SettingsSlider checked={replace} onChange={(next) => update({ replacePrompt: next })} label='Replace the built-in prompt' />
				<span className='text-[13px] text-loophole-fg-2'>Replace the built-in prompt instead of adding to it</span>
			</div>
			{replace ? <div className='mt-2'>
				<SettingsNote>
					{(custom.prompt ?? '').trim() === ''
						? 'Nothing to replace it with yet, so the built-in prompt is still used.'
						: `Only your prompt is used. ${expert.name}'s role limits still apply.${expert.id === 'sara' ? ' Sara needs to answer with a <plan> block; without one the team falls back to picking experts by keyword.' : ''}`}
				</SettingsNote>
			</div> : null}
			<details className='mt-2'>
				<summary className='text-[13px] text-loophole-fg-3 cursor-pointer'>Show built-in prompt</summary>
				<pre className='mt-2 p-2 text-[12px] text-loophole-fg-2 bg-loophole-bg-2 border border-loophole-border-2 rounded-md whitespace-pre-wrap break-words select-text max-h-64 overflow-y-auto'>{expert.prompt}</pre>
			</details>
		</div>

		{/* Rules */}
		<div>
			<FieldHeading
				title='Rules'
				description={`Short rules ${expert.name} must always follow, one per entry.`}
			/>
			<div className='flex flex-col gap-2'>
				{rules.map((rule, index) => <div key={index} className='flex items-start gap-2'>
					<div className='flex-1 min-w-0'>
						<DraftText
							rows={2}
							value={rule}
							placeholder='e.g. Never edit files under /generated.'
							onCommit={(text) => setRule(index, text)}
						/>
					</div>
					<RemoveButton label='Remove rule' onClick={() => removeRule(index)} />
				</div>)}
			</div>
			<div className={rules.length ? 'mt-2' : ''}>
				<VoidButtonBgDarken className='px-3 py-1 text-[13px]' onClick={addRule}>Add rule</VoidButtonBgDarken>
			</div>
		</div>

		{/* Skills */}
		<div>
			<FieldHeading
				title='Skills'
				description={`Reusable know-how ${expert.name} can apply when it fits the work: a checklist, a house style, how to run your tests.`}
			/>
			<div className='flex flex-col gap-3'>
				{skills.map((skill) => <div key={skill.id} className={`border border-loophole-border-2 rounded-md p-3 flex flex-col gap-2 ${skill.enabled ? '' : 'opacity-60'}`}>
					<div className='flex items-center gap-2'>
						<div className='flex-1 min-w-0'>
							<DraftText
								rows={1}
								singleLine
								value={skill.name}
								placeholder='Skill name, e.g. Run the tests'
								onCommit={(text) => setSkill(skill.id, { name: text })}
							/>
						</div>
						<SettingsSlider checked={skill.enabled} onChange={(next) => setSkill(skill.id, { enabled: next })} label={`Use skill ${skill.name || ''}`.trim()} />
						<RemoveButton label='Remove skill' onClick={() => removeSkill(skill.id)} />
					</div>
					<DraftText
						rows={5}
						value={skill.instructions}
						placeholder='What to do, step by step. Write it as instructions to the expert.'
						onCommit={(text) => setSkill(skill.id, { instructions: text })}
					/>
				</div>)}
			</div>
			<div className={skills.length ? 'mt-2' : ''}>
				<VoidButtonBgDarken className='px-3 py-1 text-[13px]' onClick={addSkill}>Add skill</VoidButtonBgDarken>
			</div>
		</div>
	</div>
}

/** Settings > Experts: models, on/off, approval, and each expert's own prompt, rules and skills. */
export const ExpertsTab = ({ onManageModels }: { onManageModels?: () => void }) => {
	const configService = useAccessor().get('IConfigurationService')
	useExpertsConfigVersion()
	const { custom, update } = useExpertsCustom()
	const [openId, setOpenId] = useState<string | null>(null)

	const { models, loading } = useCliModels()
	const { enabled } = useEnabledCliModels()

	const chosen = configService.getValue<Record<string, string>>(LoopholeExpertsModelsSettingId) ?? {}
	const disabled = configService.getValue<string[]>(LoopholeExpertsDisabledSettingId) ?? []
	const autoApprove = configService.getValue<boolean>(LoopholeExpertsAutoApproveSettingId) === true
	const visible = visibleCliModels(models, enabled, Object.values(chosen).filter(Boolean))

	const setModel = (expertId: string, ref: string) => {
		const next = { ...chosen }
		if (ref) next[expertId] = ref
		else delete next[expertId]
		void configService.updateValue(LoopholeExpertsModelsSettingId, next)
	}
	const setEnabledFlag = (expertId: string, on: boolean) => {
		const next = disabled.filter((id) => id !== expertId)
		if (!on) next.push(expertId)
		void configService.updateValue(LoopholeExpertsDisabledSettingId, next)
	}

	return <SettingsSection
		title='Experts'
		description='The Expert Canvas team. Choose a model for each expert and give each one its own prompt, rules and skills.'
	>
		<SettingsList>
			<SettingsRow
				label='Edit files and run commands without asking'
				description='Off: you approve each edit and command in the canvas.'
			>
				<SettingsSlider
					checked={autoApprove}
					onChange={(next) => { void configService.updateValue(LoopholeExpertsAutoApproveSettingId, next) }}
					label='Edit files and run commands without asking'
				/>
			</SettingsRow>
			<SettingsRow
				label='Models'
				description={`Experts set to ${INHERIT_LABEL} use the model you picked for chat.`}
			>
				<VoidButtonBgDarken
					className='px-3 py-1 text-[13px]'
					disabled={Object.keys(chosen).length === 0}
					onClick={() => { void configService.updateValue(LoopholeExpertsModelsSettingId, {}) }}
				>Reset all to {INHERIT_LABEL}</VoidButtonBgDarken>
			</SettingsRow>
		</SettingsList>

		{!loading && models.length === 0 ? <div className='mt-3'>
			<SettingsNote>No models available yet. Connect a provider under Providers, then switch models on under Models.</SettingsNote>
		</div> : null}

		<div className='flex flex-col gap-3 mt-4'>
			{EXPERTS.map((expert) => {
				const isOn = !disabled.includes(expert.id)
				const isOpen = openId === expert.id
				const expertCustom = custom[expert.id] ?? {}
				const summary = summaryOf(expertCustom)
				return <SettingsList key={expert.id}>
					<div className={`flex flex-wrap items-center gap-3 py-3.5 px-4 ${isOn ? '' : 'opacity-60'}`}>
						<img
							src={expert.avatar}
							alt={expert.name}
							width={28}
							height={28}
							className='rounded shrink-0'
							style={{ imageRendering: 'pixelated' }}
						/>
						<div className='min-w-0 flex-1'>
							<div className='text-[15px] text-loophole-fg-1'>{expert.name}<span className='text-[13px] text-loophole-fg-3'> · {expert.role}</span></div>
							{summary ? <div className='text-[13px] text-loophole-fg-3 mt-0.5'>{summary}</div> : null}
						</div>
						<div className='flex items-center gap-3 shrink-0'>
							<CliModelSelect
								value={chosen[expert.id] ?? ''}
								models={visible}
								emptyLabel={INHERIT_LABEL}
								onChange={(ref) => setModel(expert.id, ref)}
								onManage={onManageModels}
							/>
							{expert.id !== 'sara'
								? <SettingsSlider checked={isOn} onChange={(next) => setEnabledFlag(expert.id, next)} label={`Enable ${expert.name}`} />
								: null}
							<VoidButtonBgDarken className='px-3 py-1 text-[13px]' onClick={() => setOpenId(isOpen ? null : expert.id)}>
								{isOpen ? 'Done' : 'Customize'}
							</VoidButtonBgDarken>
						</div>
					</div>
					{isOpen ? <ExpertCustomizer
						expert={expert}
						custom={expertCustom}
						update={(patch) => update(expert.id, patch)}
					/> : null}
				</SettingsList>
			})}
		</div>

		<div className='mt-4'>
			<SettingsNote>Sara always runs first to plan the work, so she cannot be switched off. Edits to prompts, rules and skills apply the next time an expert runs.</SettingsNote>
		</div>
	</SettingsSection>
}
