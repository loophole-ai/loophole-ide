/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

/**
 * expertCustomization - the user's own prompt, rules and skills for each expert.
 *
 * Edited in Settings > Experts, stored in the `loophole.experts.custom` setting
 * and folded into the expert's system prompt by `composeExpertPrompt` when the
 * expert runs. Kept free of any workbench import so both the settings page and
 * the runner can use it.
 */

import type { ExpertDef } from './expertDefs.js';

export const expertsCustomSettingId = 'loophole.experts.custom';

export type ExpertSkill = {
	id: string;
	name: string;
	instructions: string;
	enabled: boolean;
};

export type ExpertCustomization = {
	/** The user's own prompt. Added after the built-in one unless `replacePrompt` is set. */
	prompt?: string;
	/** Use `prompt` instead of the built-in role prompt. */
	replacePrompt?: boolean;
	/** One rule per entry. Always applied. */
	rules?: string[];
	/** Reusable know-how the expert can apply when it is relevant. */
	skills?: ExpertSkill[];
};

type ConfigReader = { getValue: <T>(key: string) => T | undefined };

export const readExpertCustomization = (config: ConfigReader, expertId: string): ExpertCustomization =>
	(config.getValue<Record<string, ExpertCustomization>>(expertsCustomSettingId) ?? {})[expertId] ?? {};

/** True when the user has set anything at all for this expert. */
export const hasExpertCustomization = (c: ExpertCustomization): boolean =>
	!!(c.prompt?.trim() || c.rules?.length || c.skills?.length);

/**
 * The expert's system prompt: the built-in role prompt (or the user's
 * replacement), then the user's added instructions, rules and enabled skills.
 */
export const composeExpertPrompt = (expert: ExpertDef, custom: ExpertCustomization): string => {
	const userPrompt = custom.prompt?.trim() ?? '';
	const replace = !!custom.replacePrompt && userPrompt !== '';

	const parts: string[] = [replace ? userPrompt : expert.prompt];

	if (!replace && userPrompt) {
		parts.push(`ADDITIONAL INSTRUCTIONS FROM THE USER (follow these as part of your role):\n${userPrompt}`);
	}

	const rules = (custom.rules ?? []).map(r => r.trim()).filter(Boolean);
	if (rules.length) {
		parts.push(`RULES FROM THE USER (always follow these):\n${rules.map(r => `- ${r}`).join('\n')}`);
	}

	const skills = (custom.skills ?? []).filter(s => s.enabled && s.instructions.trim());
	if (skills.length) {
		parts.push(
			`SKILLS FROM THE USER (apply a skill whenever the work matches it):\n\n` +
			skills.map(s => `## ${s.name.trim() || 'Skill'}\n${s.instructions.trim()}`).join('\n\n')
		);
	}

	return parts.join('\n\n');
};
