/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

import React, { useState } from 'react';
import { useAccessor, useChatThreadsState, useCliForms } from '../util/services.js';
import type { LoopholeCliFormRequest } from '../../../../common/loopholeCliTypes.js';
import type { CliToolState } from '../../../../common/sendLLMMessageTypes.js';
import { ToolCard, firstLineOf } from './tool-ui/ToolCard.js';
import { rowsOfQuestionTool, summaryOfAnswer } from './cliFormLogic.js';
import type { FormAnswer } from './cliFormLogic.js';
import { AnswerSummary, FormCardView } from './CliFormCard.js';

// Chat-thread wrapper: replies to the CLI session and clears the form from the thread.
const FormCard = ({ form, threadId, byLabel, onSubmitted, onSkipped }: {
	form: LoopholeCliFormRequest;
	threadId: string;
	byLabel?: string;
	onSubmitted?: (answer: FormAnswer) => void;
	onSkipped?: () => void;
}) => {
	const accessor = useAccessor();
	const chatThreadsService = accessor.get('IChatThreadService');
	const cliService = accessor.get('ILoopholeCliService');
	const threadsState = useChatThreadsState();
	const threadSessionID = threadsState.allThreads[threadId]?.state.cliSessionId;
	const replySessionID = form.sessionID || threadSessionID || '';

	return <FormCardView
		form={form}
		byLabel={byLabel}
		onSubmit={async (answer) => {
			await cliService.formReply(replySessionID, form.id, answer);
			onSubmitted?.(answer);
			chatThreadsService.removeCliForm(threadId, form.id);
		}}
		onSkip={async () => {
			await cliService.formCancel(replySessionID, form.id);
			onSkipped?.();
			chatThreadsService.removeCliForm(threadId, form.id);
		}}
	/>;
};

export const LooseFormCard = ({ form, threadId, byLabel }: { form: LoopholeCliFormRequest; threadId: string; byLabel?: string }) => {
	return <FormCard form={form} threadId={threadId} byLabel={byLabel} />;
};

export const QuestionToolCard = ({ tool, form, threadId }: { tool: CliToolState; form: LoopholeCliFormRequest | undefined; threadId: string }) => {
	const [submitted, setSubmitted] = useState<{ form: LoopholeCliFormRequest; answer: FormAnswer } | undefined>(undefined);
	const [skipped, setSkipped] = useState(false);

	if (form && !submitted && !skipped) {
		return <FormCard
			form={form}
			threadId={threadId}
			onSubmitted={(answer) => setSubmitted({ form, answer })}
			onSkipped={() => setSkipped(true)}
		/>;
	}
	if (submitted) return <AnswerSummary rows={summaryOfAnswer(submitted.form, submitted.answer)} skipped={false} />;
	if (skipped) return <AnswerSummary rows={[]} skipped={true} />;
	if (tool.status === 'done') {
		const rows = rowsOfQuestionTool(tool);
		if (rows) return <AnswerSummary rows={rows} skipped={false} />;
	}
	if (tool.status === 'error') {
		return <AnswerSummary rows={[]} skipped={true} note={tool.error ? firstLineOf(tool.error) : undefined} />;
	}
	return <ToolCard tool={tool} />;
};

// Ask-follow-question card for the Loophole CLI (`form.created`).
// Renders every pending question form for the thread; answers and skips flow
// through ILoopholeCliService.formReply / formCancel inside FormCard, which
// also removes the form from the pending list once answered.
export const CliQuestionCard = ({ threadId }: { threadId: string }) => {
	const forms = useCliForms(threadId);

	if (forms.length === 0) return null;

	return <div className='flex flex-col gap-1 w-full'>
		{forms.map((form) => <LooseFormCard key={form.id} form={form} threadId={threadId} />)}
	</div>;
};
