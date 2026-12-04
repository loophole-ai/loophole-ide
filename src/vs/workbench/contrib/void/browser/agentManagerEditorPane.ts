/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

// Editor tab for running several agents at once, each in its own worktree.

import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { EditorInput } from '../../../common/editor/editorInput.js';
import * as nls from '../../../../nls.js';
import { EditorExtensions, IUntypedEditorInput } from '../../../common/editor.js';
import { EditorPane } from '../../../browser/parts/editor/editorPane.js';
import { IEditorGroup } from '../../../services/editor/common/editorGroupsService.js';
import { ITelemetryService } from '../../../../platform/telemetry/common/telemetry.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { IStorageService } from '../../../../platform/storage/common/storage.js';
import { Dimension } from '../../../../base/browser/dom.js';
import { EditorPaneDescriptor, IEditorPaneRegistry } from '../../../browser/editor.js';
import { SyncDescriptor } from '../../../../platform/instantiation/common/descriptors.js';
import { Action2, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { ServicesAccessor } from '../../../../editor/browser/editorExtensions.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { URI } from '../../../../base/common/uri.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { KeyCode, KeyMod } from '../../../../base/common/keyCodes.js';
import { KeybindingWeight } from '../../../../platform/keybinding/common/keybindingsRegistry.js';
import { toDisposable } from '../../../../base/common/lifecycle.js';

import { mountAgentManager } from './react/out/agent-manager-tsx/index.js';

// ── Editor Input ──────────────────────────────────────────────────────────────

class AgentManagerInput extends EditorInput {

	static readonly ID = 'workbench.input.loophole.agentManager';

	static readonly RESOURCE = URI.from({
		scheme: 'loophole',
		path: 'agent-manager',
	});

	readonly resource = AgentManagerInput.RESOURCE;

	constructor() {
		super();
	}

	override get typeId(): string {
		return AgentManagerInput.ID;
	}

	override getName(): string {
		return nls.localize('agentManagerInputName', 'Agent Manager');
	}

	override getIcon() {
		return Codicon.layers;
	}

	override matches(otherInput: EditorInput | IUntypedEditorInput): boolean {
		return otherInput instanceof AgentManagerInput;
	}
}

// ── Editor Pane ───────────────────────────────────────────────────────────────

class AgentManagerPane extends EditorPane {
	static readonly ID = 'workbench.pane.loophole.agentManager';

	constructor(
		group: IEditorGroup,
		@ITelemetryService telemetryService: ITelemetryService,
		@IThemeService themeService: IThemeService,
		@IStorageService storageService: IStorageService,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
	) {
		super(AgentManagerPane.ID, group, telemetryService, themeService, storageService);
	}

	protected createEditor(parent: HTMLElement): void {
		parent.style.height = '100%';
		parent.style.width = '100%';

		const container = document.createElement('div');
		container.style.height = '100%';
		container.style.width = '100%';
		parent.appendChild(container);

		this.instantiationService.invokeFunction(accessor => {
			const disposeFn = mountAgentManager(container, accessor)?.dispose;
			this._register(toDisposable(() => disposeFn?.()));
		});
	}

	override layout(_dimension: Dimension): void {
		// React handles layout internally
	}

	override get minimumWidth() { return 640; }
}

// ── Register EditorPane ───────────────────────────────────────────────────────

Registry.as<IEditorPaneRegistry>(EditorExtensions.EditorPane).registerEditorPane(
	EditorPaneDescriptor.create(
		AgentManagerPane,
		AgentManagerPane.ID,
		nls.localize('agentManagerPane', 'Agent Manager'),
	),
	[new SyncDescriptor(AgentManagerInput)]
);

// ── Toggle action (open if closed, focus if open, close if focused) ───────────

export const OPEN_AGENT_MANAGER_ACTION_ID = 'workbench.action.loophole.agentManager.toggle';

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: OPEN_AGENT_MANAGER_ACTION_ID,
			title: nls.localize2('agentManagerToggle', 'Loophole: Toggle Agent Manager'),
			icon: Codicon.layers,
			f1: true,
			keybinding: {
				weight: KeybindingWeight.WorkbenchContrib,
				primary: KeyMod.CtrlCmd | KeyMod.Shift | KeyMod.Alt | KeyCode.KeyM,
			},
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const editorService = accessor.get(IEditorService);
		const instantiationService = accessor.get(IInstantiationService);

		// If already open — focus it if not active, close it if active (toggle)
		const openEditors = editorService.findEditors(AgentManagerInput.RESOURCE);
		if (openEditors.length !== 0) {
			const openEditor = openEditors[0].editor;
			const isActive = editorService.activeEditor?.resource?.fsPath === openEditor.resource?.fsPath;
			if (isActive) {
				await editorService.closeEditors(openEditors);
			} else {
				await editorService.openEditor(openEditor, { pinned: true });
			}
			return;
		}

		// Not open — open it
		const input = instantiationService.createInstance(AgentManagerInput);
		await editorService.openEditor(input, { pinned: true });
	}
});
