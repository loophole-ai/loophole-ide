/*--------------------------------------------------------------------------------------
 *  Copyright 2026 Loophole AI. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

/**
 * ExpertHistoryList — past Expert Canvas runs.
 *
 * Markup/behaviour mirrors the chat `PastThreadsList` in
 * `sidebar-tsx/SidebarThreadSelector.tsx` (same classes, numInitialThreads,
 * Today/Yesterday date, hover trash + two-step confirm), but reads from the
 * **separate, encrypted, on-disk expert history** (`expertHistoryService`),
 * NOT chat threads and NOT any Loophole CLI session. Restoring a run restores
 * the canvas view; nothing is replayed to a model.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Trash2, X } from 'lucide-react';
import { IconShell1 } from '../markdown/ApplyBlockHoverButtons.js';
import {
	deleteExpertHistory,
	listExpertHistory,
	onExpertHistoryChanged,
	restoreExpertHistory,
	type ExpertHistoryEntry,
} from './expertHistoryService.js';

const numInitialThreads = 3;

// Format date to display as today, yesterday, or date (same as PastThreadsList)
const formatDate = (date: Date) => {
	const now = new Date();
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	const yesterday = new Date(today);
	yesterday.setDate(yesterday.getDate() - 1);

	if (date >= today) {
		return 'Today';
	} else if (date >= yesterday) {
		return 'Yesterday';
	} else {
		return `${date.toLocaleString('default', { month: 'short' })} ${date.getDate()}`;
	}
};

export const ExpertHistoryList = ({ className = '' }: { className?: string }) => {
	const [entries, setEntries] = useState<ExpertHistoryEntry[]>([]);
	const [showAll, setShowAll] = useState(false);
	const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

	const refresh = useCallback(() => {
		void listExpertHistory().then(setEntries);
	}, []);

	// listExpertHistory() waits for init, so this is safe even though this child
	// mounts before ExpertCanvas's init effect runs.
	useEffect(() => { refresh(); }, [refresh]);
	// Re-read when a save/delete actually lands on disk (saves are debounced, so
	// listening to the canvas store would read before the file exists).
	useEffect(() => onExpertHistoryChanged(refresh), [refresh]);

	const sorted = [...entries].sort((a, b) => b.lastModified - a.lastModified);
	const hasMoreThreads = sorted.length > numInitialThreads;
	const displayThreads = showAll ? sorted : sorted.slice(0, numInitialThreads);

	if (sorted.length === 0) {
		return <></>;
	}

	return (<>
		<div className='pt-6 mb-2 text-loophole-fg-3 text-root select-none pointer-events-none'>Previous Runs</div>
		<div className={`flex flex-col mb-2 gap-2 w-full text-nowrap text-loophole-fg-3 select-none relative ${className}`}>
			{displayThreads.map((entry, i) => (
				<PastExpertElement
					key={entry.id}
					entry={entry}
					idx={i}
					hoveredIdx={hoveredIdx}
					setHoveredIdx={setHoveredIdx}
					onChanged={refresh}
				/>
			))}

			{hasMoreThreads && !showAll && (
				<div
					className="text-loophole-fg-3 opacity-80 hover:opacity-100 hover:brightness-115 cursor-pointer p-1 text-xs"
					onClick={() => setShowAll(true)}
				>
					Show {sorted.length - numInitialThreads} more...
				</div>
			)}
			{hasMoreThreads && showAll && (
				<div
					className="text-loophole-fg-3 opacity-80 hover:opacity-100 hover:brightness-115 cursor-pointer p-1 text-xs"
					onClick={() => setShowAll(false)}
				>
					Show less
				</div>
			)}
		</div>
	</>);
};

const PastExpertElement = ({ entry, idx, hoveredIdx, setHoveredIdx, onChanged }: {
	entry: ExpertHistoryEntry;
	idx: number;
	hoveredIdx: number | null;
	setHoveredIdx: (idx: number | null) => void;
	onChanged: () => void;
}) => {
	const firstMsg = entry.goal?.trim() || entry.experts.flatMap(e => e.messages).find(m => m.role === 'user')?.content || '""';
	const numMessages = entry.experts.reduce(
		(n, e) => n + e.messages.filter(m => m.role === 'assistant' || m.role === 'user').length, 0);

	const detailsHTML = <span>
		<span className='opacity-60'>{numMessages}</span>
		{` `}
		{formatDate(new Date(entry.lastModified))}
	</span>;

	return <div
		className={`
			py-1 px-2 rounded text-sm bg-zinc-700/5 hover:bg-zinc-700/10 dark:bg-zinc-300/5 dark:hover:bg-zinc-300/10 cursor-pointer opacity-80 hover:opacity-100
		`}
		onClick={() => { void restoreExpertHistory(entry.id); }}
		onMouseEnter={() => setHoveredIdx(idx)}
		onMouseLeave={() => setHoveredIdx(null)}
	>
		<div className="flex items-center justify-between gap-1">
			<span className="flex items-center gap-2 min-w-0 overflow-hidden">
				<span className="truncate overflow-hidden text-ellipsis"
					data-tooltip-id='loophole-tooltip'
					data-tooltip-content={numMessages + ' messages'}
					data-tooltip-place='top'
				>{firstMsg}</span>
			</span>

			<div className="flex items-center gap-x-1 opacity-60">
				{idx === hoveredIdx ?
					<TrashButton id={entry.id} onChanged={onChanged} />
					: <>{detailsHTML}</>
				}
			</div>
		</div>
	</div>;
};

const TrashButton = ({ id, onChanged }: { id: string; onChanged: () => void }) => {
	const [isTrashPressed, setIsTrashPressed] = useState(false);

	return (isTrashPressed ?
		<div className='flex flex-nowrap text-nowrap gap-1'>
			<IconShell1
				Icon={X}
				className='size-[11px]'
				onClick={(e) => { e.stopPropagation(); setIsTrashPressed(false); }}
				data-tooltip-id='loophole-tooltip'
				data-tooltip-place='top'
				data-tooltip-content='Cancel'
			/>
			<IconShell1
				Icon={Check}
				className='size-[11px]'
				onClick={(e) => { e.stopPropagation(); setIsTrashPressed(false); void deleteExpertHistory(id).then(onChanged); }}
				data-tooltip-id='loophole-tooltip'
				data-tooltip-place='top'
				data-tooltip-content='Confirm'
			/>
		</div>
		: <IconShell1
			Icon={Trash2}
			className='size-[11px]'
			onClick={(e) => { e.stopPropagation(); setIsTrashPressed(true); }}
			data-tooltip-id='loophole-tooltip'
			data-tooltip-place='top'
			data-tooltip-content='Delete history entry'
		/>
	);
};
