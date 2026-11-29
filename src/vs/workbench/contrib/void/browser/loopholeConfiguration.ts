/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

// Workbench settings for the Loophole CLI backend and Loophole FIM autocomplete.
// Registered via ConfigurationRegistry, matching how VS Code core declares its settings
// (e.g. `chat.agentHost.mistralAgent.*` in chat.shared.contribution.ts).

import * as nls from '../../../../nls.js';
import { Extensions as ConfigurationExtensions, ConfigurationScope, type IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../platform/registry/common/platform.js';

export const LoopholeCliEnabledSettingId = 'loophole.cli.enabled';
/** Legacy single-model setting; kept as the fallback when a role has no explicit model. */
export const LoopholeCliModelSettingId = 'loophole.cli.model';

export type LoopholeCliModelRole = 'default' | 'small' | 'subagent' | 'autocompletion' | 'speechToText' | 'commitMessage';

export const loopholeCliModelSettingId = (role: LoopholeCliModelRole) => `loophole.cli.models.${role}`;

/** Models switched off in Settings > Models; they disappear from every picker. */
export const LoopholeCliEnabledModelsSettingId = 'loophole.cli.models.enabled';

/** Permission actions the user has set to always-allow on the Permissions settings page. */
export const LoopholePermissionsAlwaysAllowedSettingId = 'loophole.permissions.alwaysAllowed';

/** OpenAI-compatible providers added in Settings > Providers. */
export const LoopholeCliCustomProvidersSettingId = 'loophole.cli.customProviders';

/** Expert Canvas: per-expert CLI model (`{ [expertId]: "providerID/modelID" }`; missing = same as chat). */
export const LoopholeExpertsModelsSettingId = 'loophole.experts.models';
/** Expert Canvas: ids of experts switched off. */
export const LoopholeExpertsDisabledSettingId = 'loophole.experts.disabled';
/** Expert Canvas: let experts edit files and run commands without asking. */
export const LoopholeExpertsAutoApproveSettingId = 'loophole.experts.autoApprove';
/** Expert Canvas: per-expert custom prompt, rules and skills (`{ [expertId]: { prompt, replacePrompt, rules, skills } }`). */
export const LoopholeExpertsCustomSettingId = 'loophole.experts.custom';

export const LoopholeNotificationCategorySettingId = (category: 'chatErrors' | 'applyChanges' | 'commitMessages' | 'voice') =>
	`loophole.notifications.${category}`;

export const LoopholeFimEnabledSettingId = 'loophole.fim.enabled';
export const LoopholeFimApiKeySettingId = 'loophole.fim.apiKey';
export const LoopholeFimModelSettingId = 'loophole.fim.model';

const roleProperties = {
	'default': nls.localize('loophole.cli.models.default', 'Model used by chat, agents, apply, and every request without a more specific role.'),
	'small': nls.localize('loophole.cli.models.small', 'Fast model used for small background tasks such as titles and summaries.'),
	'subagent': nls.localize('loophole.cli.models.subagent', 'Default model used by task-tool subagents.'),
	'autocompletion': nls.localize('loophole.cli.models.autocompletion', 'Model used for inline autocomplete suggestions.'),
	'speechToText': nls.localize('loophole.cli.models.speechToText', 'Model used to transcribe speech to text.'),
	'commitMessage': nls.localize('loophole.cli.models.commitMessage', 'Model used by the commit message generator.'),
};

const configurationRegistry = Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration);
configurationRegistry.registerConfiguration({
	id: 'loophole',
	title: nls.localize('loopholeConfigurationTitle', 'Loophole'),
	type: 'object',
	properties: {
		[LoopholeCliEnabledSettingId]: {
			type: 'boolean',
			description: nls.localize('loophole.cli.enabled', 'When enabled, Loophole uses the Loophole CLI for providers, models, and chat.'),
			default: true,
		},
		[LoopholeCliModelSettingId]: {
			type: 'string',
			description: nls.localize('loophole.cli.model', 'Fallback CLI model, as "providerID/modelID". Prefer the per-role Models settings.'),
			default: '',
		},
		[loopholeCliModelSettingId('default')]: {
			type: 'string',
			description: roleProperties['default'],
			default: '',
		},
		[loopholeCliModelSettingId('small')]: {
			type: 'string',
			description: roleProperties['small'],
			default: '',
		},
		[loopholeCliModelSettingId('subagent')]: {
			type: 'string',
			description: roleProperties['subagent'],
			default: '',
		},
		[loopholeCliModelSettingId('autocompletion')]: {
			type: 'string',
			description: roleProperties['autocompletion'],
			default: '',
		},
		[loopholeCliModelSettingId('speechToText')]: {
			type: 'string',
			description: roleProperties['speechToText'],
			default: '',
		},
		[loopholeCliModelSettingId('commitMessage')]: {
			type: 'string',
			description: roleProperties['commitMessage'],
			default: '',
		},
		[LoopholeCliEnabledModelsSettingId]: {
			type: 'array',
			items: { type: 'string' },
			description: nls.localize('loophole.cli.models.enabled', 'Models switched on in Settings > Models, as "providerID/modelID". Only these appear in the model pickers; every model starts unchecked.'),
			default: [],
		},
		[LoopholePermissionsAlwaysAllowedSettingId]: {
			type: 'array',
			items: { type: 'string' },
			description: nls.localize('loophole.permissions.alwaysAllowed', 'Permission actions the user has preset to always-allow on the Permissions settings page. Asked-once actions are auto-answered in the sidebar, never shown to the user.'),
			default: [],
		},
		[LoopholeCliCustomProvidersSettingId]: {
			type: 'array',
			description: nls.localize('loophole.cli.customProviders', 'OpenAI-compatible providers added in Settings > Providers.'),
			default: [],
		},
		[LoopholeExpertsModelsSettingId]: {
			type: 'object',
			additionalProperties: { type: 'string' },
			description: nls.localize('loophole.experts.models', 'CLI model per Expert Canvas expert, as \"providerID/modelID\". An expert with no entry uses the chat model.'),
			default: {},
		},
		[LoopholeExpertsDisabledSettingId]: {
			type: 'array',
			items: { type: 'string' },
			description: nls.localize('loophole.experts.disabled', 'Expert Canvas experts that are switched off.'),
			default: [],
		},
		[LoopholeExpertsAutoApproveSettingId]: {
			type: 'boolean',
			description: nls.localize('loophole.experts.autoApprove', 'Let Expert Canvas experts edit files and run commands without asking first.'),
			default: false,
		},
		[LoopholeExpertsCustomSettingId]: {
			type: 'object',
			additionalProperties: {
				type: 'object',
				properties: {
					prompt: { type: 'string' },
					replacePrompt: { type: 'boolean' },
					rules: { type: 'array', items: { type: 'string' } },
					skills: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								id: { type: 'string' },
								name: { type: 'string' },
								instructions: { type: 'string' },
								enabled: { type: 'boolean' },
							},
						},
					},
				},
			},
			description: nls.localize('loophole.experts.custom', 'Custom prompt, rules and skills per Expert Canvas expert. Edit them in Settings > Experts.'),
			default: {},
		},
		'loophole.updates.checkOnStartup': {
			type: 'boolean',
			description: nls.localize('loophole.updates.checkOnStartup', 'Check for Loophole CLI and editor updates when the workbench starts.'),
			default: true,
		},
		'loophole.voice.enabled': {
			type: 'boolean',
			description: nls.localize('loophole.voice.enabled', 'Show the microphone button in the composer. Speech-to-text uses the provider model selected in Settings > Voice.'),
			default: true,
		},
		[LoopholeNotificationCategorySettingId('chatErrors')]: {
			type: 'boolean',
			description: nls.localize('loophole.notifications.chatErrors', 'Show a notification when a chat response fails.'),
			default: true,
		},
		[LoopholeNotificationCategorySettingId('applyChanges')]: {
			type: 'boolean',
			description: nls.localize('loophole.notifications.applyChanges', 'Show a notification when applying an edit fails.'),
			default: true,
		},
		[LoopholeNotificationCategorySettingId('commitMessages')]: {
			type: 'boolean',
			description: nls.localize('loophole.notifications.commitMessages', 'Show a notification when a commit message cannot be generated.'),
			default: true,
		},
		[LoopholeNotificationCategorySettingId('voice')]: {
			type: 'boolean',
			description: nls.localize('loophole.notifications.voice', 'Show a notification when voice input fails.'),
			default: true,
		},
		[LoopholeFimEnabledSettingId]: {
			type: 'boolean',
			description: nls.localize('loophole.fim.enabled', 'When enabled, Loophole provides inline completions via the Inception FIM API. Does nothing unless an Inception API key is configured.'),
			default: true,
		},
		[LoopholeFimApiKeySettingId]: {
			type: 'string',
			description: nls.localize('loophole.fim.apiKey', 'Inception API key used by Loophole FIM autocomplete (https://api.inceptionlabs.ai). Never synced.'),
			default: '',
			scope: ConfigurationScope.MACHINE,
		},
		[LoopholeFimModelSettingId]: {
			type: 'string',
			description: nls.localize('loophole.fim.model', 'Inception model used by Loophole FIM autocomplete.'),
			default: 'mercury-edit-2',
		},
	},
});
