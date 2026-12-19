/*
 * This file is part of Nurse Scheduling Project, see <https://github.com/j3soon/nurse-scheduling>.
 *
 * Copyright (C) 2023-2026 Johnson Sun
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as
 * published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// A list component that allows reordering of card items by dragging.
// Note that this file highly duplicates with DataTable.tsx.
'use client';

import { useI18n } from '@/i18n/I18nProvider';
import { ReorderButtons } from './ReorderButtons';
import { ReactNode, useRef, useState } from 'react';
import { ERROR_SHOULD_NOT_HAPPEN } from '../constants/errors';
import { FiCopy, FiEdit2, FiTrash2 } from 'react-icons/fi';

interface DraggableCardListProps<T> {
  title: string;
  headerAction?: ReactNode;
  isEditable?: (item: T) => boolean;
  isDeletable?: (item: T) => boolean;
  isDuplicable?: (item: T) => boolean;
  items: T[];
  emptyMessage: string;
  renderContent: (item: T, index: number) => ReactNode;
  // Omit for items that are edited in place.
  onEdit?: (index: number) => void;
  onDuplicate?: (index: number) => void;
  onDelete: (index: number) => void;
  onReorder?: (newItems: T[]) => void;
}

export function DraggableCardList<T>({
  title,
  headerAction,
  isEditable,
  isDeletable,
  isDuplicable,
  items,
  emptyMessage,
  renderContent,
  onEdit,
  onDuplicate,
  onDelete,
  onReorder,
}: DraggableCardListProps<T>) {
  const { t } = useI18n();
  const dragIndexRef = useRef<number | null>(null);
  const [dragOverState, setDragOverState] = useState<{ index: number; insertAfter: boolean } | null>(null);
  // Controls and regions with their own gestures can opt out of starting a reorder.
  const [controlPressIndex, setControlPressIndex] = useState<number | null>(null);

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>, index: number) => {
    dragIndexRef.current = index;
    e.dataTransfer.setData('text/plain', index.toString());
    e.currentTarget.classList.add('opacity-50');
  };

  const handleDragEnd = (e: React.DragEvent<HTMLDivElement>) => {
    dragIndexRef.current = null;
    e.currentTarget.classList.remove('opacity-50');
    setDragOverState(null);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>, index: number) => {
    if (dragIndexRef.current === null) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const insertAfter = e.clientY > rect.top + rect.height / 2;
    setDragOverState({ index, insertAfter });
  };

  const handleDragLeave = () => {
    setDragOverState(null);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>, dropIndex: number) => {
    e.preventDefault();
    setDragOverState(null);

    const dragIndex = dragIndexRef.current;
    if (dragIndex === null) return;
    if (!onReorder) {
      console.error(`onReorder is not defined. ${ERROR_SHOULD_NOT_HAPPEN}`);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const insertAfter = e.clientY > rect.top + rect.height / 2;
    const insertionIndex = insertAfter ? dropIndex + 1 : dropIndex;
    const adjustedDropIndex = dragIndex < insertionIndex ? insertionIndex - 1 : insertionIndex;

    const newItems = [...items];
    const [draggedItem] = newItems.splice(dragIndex, 1);
    newItems.splice(adjustedDropIndex, 0, draggedItem);
    onReorder(newItems);
  };

  return (
    <div className="bg-white shadow-md rounded-lg overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-200">
        <h3 className="text-lg font-semibold text-gray-800">{title}</h3>
        {headerAction}
      </div>

      {items.length === 0 ? (
        <div className="px-6 py-8 text-center text-gray-500">
          {emptyMessage}
        </div>
      ) : (
        <div className="divide-y divide-gray-200">
          {items.map((item, index) => {
            const isDraggable = !!onReorder;
            const showEditActions = isEditable?.(item) ?? true;
            const canDrag = isDraggable && controlPressIndex !== index;
            return (
              <div
                key={index}
                className={`px-4 py-2 ${isDraggable ? 'cursor-move hover:bg-gray-50' : ''} ${
                  dragOverState?.index === index
                    ? (dragOverState.insertAfter ? 'border-b-2 border-b-blue-500' : 'border-t-2 border-t-blue-500')
                    : ''
                }`}
                draggable={canDrag}
                onPointerDown={isDraggable ? (e) => setControlPressIndex(
                  e.target instanceof Element && e.target.closest('input, textarea, select, [data-card-no-drag]') ? index : null,
                ) : undefined}
                onDragStart={canDrag ? (e) => handleDragStart(e, index) : undefined}
                onDragEnd={isDraggable ? handleDragEnd : undefined}
                onDragOver={isDraggable ? (e) => handleDragOver(e, index) : undefined}
                onDragLeave={isDraggable ? handleDragLeave : undefined}
                onDrop={isDraggable ? (e) => handleDrop(e, index) : undefined}
              >
                <div className="flex flex-col gap-2 items-start justify-between sm:flex-row">
                  <div className="w-full min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {renderContent(item, index)}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 sm:ml-4">
                    {isDraggable && (
                      <ReorderButtons
                        label={t("{value0} item {value1}", { value0: title, value1: index + 1 })}
                        canMoveUp={index > 0}
                        canMoveDown={index < items.length - 1}
                        onMove={direction => {
                          const next = [...items];
                          const [moved] = next.splice(index, 1);
                          next.splice(index + direction, 0, moved);
                          onReorder?.(next);
                        }}
                      />
                    )}
                    {showEditActions && onEdit && (
                      <button
                        onClick={() => onEdit(index)}
                        className="text-blue-600 hover:text-blue-900 flex min-h-11 sm:min-h-0 items-center gap-1 text-sm"
                      >
                        <FiEdit2 className="h-4 w-4" />
                        {t("Edit")}</button>
                    )}
                    {showEditActions && onDuplicate && (isDuplicable?.(item) ?? true) && (
                      <button
                        onClick={() => onDuplicate(index)}
                        className="text-indigo-600 hover:text-indigo-800 flex min-h-11 sm:min-h-0 items-center gap-1 text-sm"
                      >
                        <FiCopy className="h-4 w-4" />
                        {t("Duplicate")}</button>
                    )}
                    {(isDeletable?.(item) ?? true) && (
                      <button
                        onClick={() => onDelete(index)}
                        className="text-red-600 hover:text-red-900 flex min-h-11 sm:min-h-0 items-center gap-1 text-sm"
                      >
                        <FiTrash2 className="h-4 w-4" />
                        {t("Delete")}</button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
