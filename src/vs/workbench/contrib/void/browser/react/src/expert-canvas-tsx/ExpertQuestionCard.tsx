/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

/**
 * ExpertQuestionCard - what an expert's question looks like to the user.
 *
 * It is the same card the chat sidebar uses for the question tool. Answering
 * replies to the CLI session the form came from, which lets the expert carry on;
 * skipping dismisses the form, and the expert is told there was no answer.
 */

import React from 'react';
import { useAccessor } from '../util/services.js';
import { summaryOfAnswer } from '../sidebar-tsx/cliFormLogic.js';
import { AnswerSummary, FormCardView } from '../sidebar-tsx/CliFormCard.js';
import { expertCanvasStore, type ExpertQuestion } from './expertCanvasStore.js';

const ExpertQuestionCard = ({ question, expertName }: { question: ExpertQuestion; expertName: string }) => {
	const cliService = useAccessor().get('ILoopholeCliService');

	if (question.status === 'answered') {
		return <AnswerSummary rows={summaryOfAnswer(question.form, question.answer ?? {})} skipped={false} />;
	}
	if (question.status === 'skipped') {
		return <AnswerSummary rows={[]} skipped={true} />;
	}

	return <FormCardView
		form={question.form}
		byLabel={expertName}
		onSubmit={async (answer) => {
			// The form's own session, not the expert's: a subagent asks in a child session.
			await cliService.formReply(question.form.sessionID, question.form.id, answer);
			expertCanvasStore.resolveQuestion(question.id, 'answered', answer);
		}}
		onSkip={async () => {
			await cliService.formCancel(question.form.sessionID, question.form.id);
			expertCanvasStore.resolveQuestion(question.id, 'skipped');
		}}
	/>;
};

/** Every question one expert has asked this run, pending ones as a card, the rest as a one-line summary. */
export const ExpertQuestions = ({ questions, expertName }: { questions: ExpertQuestion[]; expertName: string }) => {
	if (questions.length === 0) return null;
	return <div className='flex flex-col gap-1.5 mt-2'>
		{questions.map(q => <ExpertQuestionCard key={q.id} question={q} expertName={expertName} />)}
	</div>;
};

export const hasPendingQuestion = (questions: ExpertQuestion[], expertId: string): boolean =>
	questions.some(q => q.expertId === expertId && q.status === 'pending');
