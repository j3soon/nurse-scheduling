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

// A component for managing a list of items and groups, and the relationships between them.
'use client';

import { translator, type Translator } from '@/i18n/messages';
import { useI18n } from '@/i18n/I18nProvider';
import React, { useState, useEffect } from 'react';
import { DataTable } from '@/components/DataTable';
import { AddEditItemGroupForm } from '@/components/AddEditItemGroupForm';
import PageDocumentationLink from '@/components/PageDocumentationLink';
import ToggleButton from '@/components/ToggleButton';
import { useItemTableColumns, useGroupTableColumns } from '@/components/TableColumns';
import { isReservedKeyword } from '@/utils/keywords';
import { isDateSelectorShape } from '@/utils/calendar';
import { ERROR_SHOULD_NOT_HAPPEN } from '@/constants/errors';
import { Mode } from '@/constants/modes';
import { Item, Group, DataType } from '@/types/scheduling';
import { saveScrollPosition, restoreScrollPosition } from '@/utils/scrolling';
import { useTabSwitchWarning } from '@/utils/unsavedEditingState';
import { isImeCompositionKeyEvent } from '@/utils/keyboardEvents';

const getLabels = (dataType: DataType, t: Translator = translator('en')) => {
  switch (dataType) {
    case DataType.DATES:
      return { itemLabel: t("Date"), itemLabelPlural: t("Dates") };
    case DataType.PEOPLE:
      return { itemLabel: t("Person"), itemLabelPlural: t("People") };
    case DataType.SHIFT_TYPES:
      return { itemLabel: t("Shift Type"), itemLabelPlural: t("Shift Types") };
    default:
      return { itemLabel: t("Item"), itemLabelPlural: t("Items") };
  }
};

export interface ItemGroupEditorPageData {
  items: Item[];
  groups: Group[];
}

interface ItemGroupEditorPageProps {
  title: string;
  documentationHref: string;
  data: ItemGroupEditorPageData;
  dataType: DataType;
  mode: Mode;
  setMode: (mode: Mode) => void;
  itemsReadOnly?: boolean;
  groupsReadOnly?: boolean;
  children?: React.ReactNode;
  extraButtons?: React.ReactNode;
  itemTableHeaderAction?: React.ReactNode;
  addItem: (dataType: DataType, data: ItemGroupEditorPageData, id: string, groupIds: string[], description?: string) => string | undefined;
  addGroup: (dataType: DataType, data: ItemGroupEditorPageData, id: string, memberIds: string[], description?: string) => string | undefined;
  duplicateItem: (dataType: DataType, data: ItemGroupEditorPageData, id: string) => string | undefined;
  duplicateGroup: (dataType: DataType, data: ItemGroupEditorPageData, id: string) => string | undefined;
  updateItem: (dataType: DataType, data: ItemGroupEditorPageData, oldId: string, newId: string, groupIds?: string[], description?: string) => string | undefined;
  updateGroup: (dataType: DataType, data: ItemGroupEditorPageData, oldId: string, newId: string, members?: string[], description?: string) => string | undefined;
  deleteItem: (dataType: DataType, data: ItemGroupEditorPageData, id: string) => string | void;
  deleteGroup: (dataType: DataType, data: ItemGroupEditorPageData, id: string) => string | undefined;
  removeItemFromGroup: (dataType: DataType, data: ItemGroupEditorPageData, itemId: string, groupId: string) => string | undefined;
  reorderItems: (dataType: DataType, data: ItemGroupEditorPageData, reorderedItems: Item[]) => void;
  reorderGroups: (dataType: DataType, data: ItemGroupEditorPageData, newGroups: Group[]) => void;
  filterItemGroups: (items: Item[] | Group[]) => Item[] | Group[];
  renderGroupMemberSelector?: (props: {
    items: Item[];
    selectedIds: string[];
    onToggle: (id: string) => void;
  }) => React.ReactNode;
}

export default function ItemGroupEditorPage({
  title,
  documentationHref,
  data,
  dataType,
  mode,
  setMode,
  itemsReadOnly = false,
  groupsReadOnly = false,
  children,
  extraButtons,
  itemTableHeaderAction,
  addItem,
  addGroup,
  duplicateItem,
  duplicateGroup,
  updateItem,
  updateGroup,
  deleteItem,
  deleteGroup,
  removeItemFromGroup,
  reorderItems,
  reorderGroups,
  filterItemGroups,
  renderGroupMemberSelector,
}: ItemGroupEditorPageProps) {
  const { t } = useI18n();

  const { itemLabel, itemLabelPlural } = getLabels(dataType, t);
  useTabSwitchWarning(mode === Mode.ADDING || mode === Mode.EDITING || mode === Mode.INLINE_EDITING);

  const [draft, setDraft] = useState<{
    id: string;
    description: string;
    groups: string[];
    members: string[];
    editingId?: string;
    isItem: boolean;  // Whether the draft is for an item or a group
  }>({
    id: '',
    description: '',
    groups: [],
    members: [],
    isItem: true,
  });
  const [error, setError] = useState<string>('');
  const [inlineEditingId, setInlineEditingId] = useState<string>('');
  // The field being edited in inline editing mode
  const [inlineEditingField, setInlineEditingField] = useState<'id' | 'description'>('id');
  const { items, groups } = data;

  const isDuplicateId = (id: string, currentId?: string) => {
    return items.some(item => item.id === id && item.id !== currentId) ||
           groups.some(group => group.id === id && group.id !== currentId);
  };

  const isDateShapedGroupId = (id: string, isItem: boolean) =>
    dataType === DataType.DATES && !isItem && isDateSelectorShape(id);

  const saveDraft = () => {
    const trimmedId = draft.id.trim();
    const trimmedDescription = draft.description.trim();
    if (!trimmedId) {
      setError(t("{value0} ID cannot be empty", { value0: draft.isItem ? itemLabel : t("Group") }));
      return;
    }

    if (isReservedKeyword(dataType, trimmedId)) {
      setError(t("\"{value0}\" is a reserved keyword and cannot be used as an ID", { value0: trimmedId }));
      return;
    }

    if (isDateShapedGroupId(trimmedId, draft.isItem)) {
      setError(t("A date group ID cannot look like a date or date range expression."));
      return;
    }

    if (isDuplicateId(trimmedId, draft.editingId)) {
      setError(t("This ID is already used by another {value0} or group", { value0: itemLabel.toLowerCase() }));
      return;
    }

    const wasEditing = !!draft.editingId;
    const saveError = draft.isItem
      ? (draft.editingId
        ? updateItem(dataType, data, draft.editingId, trimmedId, draft.groups, trimmedDescription)
        : addItem(dataType, data, trimmedId, draft.groups, trimmedDescription))
      : (draft.editingId
        ? updateGroup(dataType, data, draft.editingId, trimmedId, draft.members, trimmedDescription)
        : addGroup(dataType, data, trimmedId, draft.members, trimmedDescription));
    if (saveError) {
      setError(saveError);
      return;
    }

    setDraft({ id: '', description: '', groups: [], members: [], isItem: true });
    setMode(Mode.NORMAL);
    setError('');
    // Restore scroll position if we were editing
    if (wasEditing) {
      restoreScrollPosition();
    }
  };

  const handleSave = () => {
    saveDraft();
  };

  const handleStartEditing = (id: string) => {
    const isItem = items.some(i => i.id === id);
    setMode(Mode.EDITING);

    if (isItem) {
      if (itemsReadOnly) {
        console.error(`Cannot edit ${itemLabel.toLowerCase()} ${id} - items are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const item = items.find(i => i.id === id);
      if (item && item.isAutoGenerated) {
        console.error(`Cannot edit auto-generated ${itemLabel.toLowerCase()} ${id}. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      if (item) {
        const itemGroups = groups
          .filter(g => g.members.includes(item.id))
          .map(g => g.id);
        setDraft({
          id: item.id,
          description: item.description,
          groups: itemGroups,
          members: [],
          editingId: id,
          isItem: true
        });
      } else {
        console.error(`${itemLabel} with ID ${id} not found during edit. ${ERROR_SHOULD_NOT_HAPPEN}`);
      }
    } else {
      if (groupsReadOnly) {
        console.error(`Cannot edit group ${id} - groups are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const targetGroup = groups.find(g => g.id === id);
      if (targetGroup && targetGroup.isAutoGenerated) {
        console.error(`Cannot edit auto-generated group ${id}. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const group = groups.find(g => g.id === id);
      if (group) {
        setDraft({
          id: group.id,
          description: group.description,
          groups: [],
          members: group.members,
          editingId: id,
          isItem: false
        });
      } else {
        console.error(`Group with ID ${id} not found during edit. ${ERROR_SHOULD_NOT_HAPPEN}`);
      }
    }
    setError('');
    // Save current scroll position and scroll to top
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const dismissActiveDraft = () => {
    const wasEditing = !!draft.editingId;
    if (mode === Mode.ADDING || mode === Mode.EDITING) {
      setMode(Mode.NORMAL);
      setDraft({ id: '', description: '', groups: [], members: [], isItem: true });
      setError('');
      if (wasEditing) {
        restoreScrollPosition();
      }
    } else if (mode === Mode.INLINE_EDITING) {
      setMode(Mode.NORMAL);
      setInlineEditingId('');
      setError('');
    }
  };

  const handleDelete = (id: string) => {
    const isItem = items.some(i => i.id === id);
    if (isItem) {
      if (itemsReadOnly) {
        console.error(`Cannot delete ${itemLabel.toLowerCase()} ${id} - items are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const item = items.find(i => i.id === id);
      if (item && item.isAutoGenerated) {
        console.error(`Cannot delete auto-generated ${itemLabel.toLowerCase()} ${id}. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const itemError = deleteItem(dataType, data, id);
      if (!itemError) dismissActiveDraft();
      setError(itemError ?? '');
    } else {
      if (groupsReadOnly) {
        console.error(`Cannot delete group ${id} - groups are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const targetGroup = groups.find(g => g.id === id);
      if (targetGroup && targetGroup.isAutoGenerated) {
        console.error(`Cannot delete auto-generated group ${id}. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const groupError = deleteGroup(dataType, data, id);
      if (!groupError) dismissActiveDraft();
      setError(groupError ?? '');
    }
  };

  const handleDuplicate = (id: string) => {
    const isItem = items.some(i => i.id === id);

    if (isItem) {
      if (itemsReadOnly) {
        console.error(`Cannot duplicate ${itemLabel.toLowerCase()} ${id} - items are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const item = items.find(i => i.id === id);
      if (item && item.isAutoGenerated) {
        console.error(`Cannot duplicate auto-generated ${itemLabel.toLowerCase()} ${id}. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const itemError = duplicateItem(dataType, data, id);
      if (!itemError) dismissActiveDraft();
      setError(itemError ?? '');
    } else {
      if (groupsReadOnly) {
        console.error(`Cannot duplicate group ${id} - groups are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const targetGroup = groups.find(g => g.id === id);
      if (targetGroup && targetGroup.isAutoGenerated) {
        console.error(`Cannot duplicate auto-generated group ${id}. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
      const groupError = duplicateGroup(dataType, data, id);
      if (!groupError) dismissActiveDraft();
      setError(groupError ?? '');
    }
  };

  const handleCancel = () => {
    const wasEditing = !!draft.editingId;
    setMode(Mode.NORMAL);
    setDraft({ id: '', description: '', groups: [], members: [], isItem: true });
    setError('');
    // Restore scroll position if we were editing
    if (wasEditing) {
      restoreScrollPosition();
    }
  };

  // Handle global keydown for Enter/Escape when form is visible
  useEffect(() => {
    if (mode !== Mode.ADDING && mode !== Mode.EDITING) return;

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !isImeCompositionKeyEvent(e)) {
        if (e.target instanceof Element && e.target.closest('[data-membership-apply]')) return;
        e.preventDefault();
        handleSave();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleCancel();
      }
    };

    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      document.removeEventListener('keydown', handleGlobalKeyDown);
    };
  });

  const handleDraftIdChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setDraft(prev => ({ ...prev, id: e.target.value }));
    setError('');
  };

  const handleDraftDescriptionChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setDraft(prev => ({ ...prev, description: e.target.value }));
  };

  const handleMemberToggle = (id: string) => {
    // Using a state updater function that takes the previous state as an argument is required for handling quick multi-select drag.
    // Since React state updates are asynchronous, directly setting the new state based on the previous state
    // could miss intermediate updates. The updater function ensures we always work with the latest state.
    if (draft.isItem) {
      setDraft(prev => ({
        ...prev,
        groups: prev.groups.includes(id)
          ? prev.groups.filter(groupId => groupId !== id)
          : [...prev.groups, id]
      }));
    } else {
      setDraft(prev => ({
        ...prev,
        members: prev.members.includes(id)
          ? prev.members.filter(memberId => memberId !== id)
          : [...prev.members, id]
      }));
    }
  };

  const handleApplySelection = (ids: string[]) => {
    setDraft(prev => prev.isItem
      ? { ...prev, groups: ids }
      : { ...prev, members: ids });
  };

  const handleStartInlineEditing = (id: string, isItem: boolean, field: 'id' | 'description' = 'id') => {
    if (isItem && itemsReadOnly) {
      console.error(`Cannot edit ${itemLabel.toLowerCase()} ${id} - items are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
      return;
    }
    if (!isItem && groupsReadOnly) {
      console.error(`Cannot edit group ${id} - groups are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
      return;
    }
    if (isItem) {
      const targetItem = items.find(i => i.id === id);
      if (targetItem && targetItem.isAutoGenerated) {
        console.error(`Cannot edit auto-generated ${itemLabel.toLowerCase()} ${id}. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
    }
    if (!isItem) {
      const targetGroup = groups.find(g => g.id === id);
      if (targetGroup && targetGroup.isAutoGenerated) {
        console.error(`Cannot edit auto-generated group ${id}. ${ERROR_SHOULD_NOT_HAPPEN}`);
        return;
      }
    }
    setMode(Mode.INLINE_EDITING);
    setInlineEditingId(id);
    setInlineEditingField(field);
    setError('');
  };

  const handleInlineSave = (id: string, field: 'id' | 'description', isItem: boolean, value: string) => {
    if (isItem && itemsReadOnly) {
      console.error(`${itemLabel} ${field} cannot be edited - items are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
      return;
    }
    if (!isItem && groupsReadOnly) {
      console.error(`Group ${field} cannot be edited - groups are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
      return;
    }

    if (field === 'id') {
      if (!value) {
        setError(t("{value0} ID cannot be empty", { value0: isItem ? itemLabel : t("Group") }));
        return;
      }

      if (isReservedKeyword(dataType, value)) {
        setError(t("\"{value0}\" is a reserved keyword and cannot be used as an ID", { value0: value }));
        return;
      }

      if (isDateShapedGroupId(value, isItem)) {
        setError(t("A date group ID cannot look like a date or date range expression."));
        return;
      }

      if (isDuplicateId(value, id)) {
        setError(t("This ID is already used by another {value0}", { value0: isItem ? itemLabel.toLowerCase() : t("group") }));
        return;
      }

      if (isItem) {
        updateItem(dataType, data, id, value, undefined, undefined);
      } else {
        const groupError = updateGroup(dataType, data, id, value);
        if (groupError) {
          setError(groupError);
          return;
        }
      }
    } else if (field === 'description') {
      if (isItem) {
        updateItem(dataType, data, id, id, undefined, value);
      } else {
        updateGroup(dataType, data, id, id, undefined, value);
      }
    }

    setMode(Mode.NORMAL);
    setInlineEditingId('');
    setError('');
  };

  const handleInlineCancel = () => {
    setMode(Mode.NORMAL);
    setInlineEditingId('');
    setError('');
  };

  const handleStartAdding = (isItem: boolean) => {
    if (isItem && itemsReadOnly) {
      console.error(`Cannot add ${itemLabel.toLowerCase()} - items are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
      return;
    }
    if (!isItem && groupsReadOnly) {
      console.error(`Cannot add group - groups are read-only. ${ERROR_SHOULD_NOT_HAPPEN}`);
      return;
    }

    // Toggle form visibility: if already adding the same type, cancel; otherwise start adding
    if (mode === Mode.ADDING && draft.isItem === isItem) {
      handleCancel();
    } else {
      setMode(Mode.ADDING);
      setDraft({ id: '', description: '', groups: [], members: [], isItem });
      setError('');
    }
  };

  const handleReorderItems = (reorderedItems: Item[]) => {
    dismissActiveDraft();
    reorderItems(dataType, data, reorderedItems);
  };

  const handleReorderGroups = (newGroups: Group[]) => {
    dismissActiveDraft();
    reorderGroups(dataType, data, newGroups);
  };

  const handleRemoveItemFromGroup = (itemId: string, groupId: string) => {
    const removeError = removeItemFromGroup(dataType, data, itemId, groupId);
    if (!removeError) dismissActiveDraft();
    setError(removeError ?? '');
  };

  // Table columns using the separate functions
  const itemColumns = useItemTableColumns({
    mode,
    inlineEditingId,
    inlineEditingField,
    error,
    showIndexPrefix: dataType !== DataType.DATES,
    groups,
    onInlineSave: handleInlineSave,
    onInlineCancel: handleInlineCancel,
    onInlineEdit: handleStartInlineEditing,
    onEdit: handleStartEditing,
    onDuplicate: handleDuplicate,
    onDelete: handleDelete,
    removeItemFromGroup: handleRemoveItemFromGroup,
    itemsReadOnly,
  });

  const groupColumns = useGroupTableColumns({
    mode,
    inlineEditingId,
    inlineEditingField,
    error,
    showIndexPrefix: false,
    memberKind: dataType === DataType.DATES ? 'dates' : dataType === DataType.SHIFT_TYPES ? 'shifts' : 'people',
    items,
    onInlineSave: handleInlineSave,
    onInlineCancel: handleInlineCancel,
    onInlineEdit: handleStartInlineEditing,
    onEdit: handleStartEditing,
    onDuplicate: handleDuplicate,
    onDelete: handleDelete,
    removeItemFromGroup: handleRemoveItemFromGroup,
    groupsReadOnly,
  });

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="text-3xl font-bold text-gray-800">{title}</h1>
          <PageDocumentationLink href={documentationHref} label={title} />
        </div>
        <div className="flex flex-wrap gap-3 sm:gap-4">
          {extraButtons}
          {!itemsReadOnly && (
            <ToggleButton
              label={t("Add {value0}", { value0: itemLabel })}
              isToggled={mode === Mode.ADDING && draft.isItem}
              onToggle={() => handleStartAdding(true)}
            />
          )}
          {!groupsReadOnly && (
            <ToggleButton
              label={t("Add Group")}
              isToggled={mode === Mode.ADDING && !draft.isItem}
              onToggle={() => handleStartAdding(false)}
            />
          )}
        </div>
      </div>

      {children}

      {error && mode !== Mode.ADDING && mode !== Mode.EDITING && (
        <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>
      )}

      {(mode === Mode.ADDING || mode === Mode.EDITING) && (
        <AddEditItemGroupForm
          key={`${draft.isItem ? 'item' : 'group'}-${draft.editingId ?? 'new'}`}
          mode={mode}
          draft={draft}
          items={items}
          groups={groups}
          itemLabel={itemLabel}
          itemLabelPlural={itemLabelPlural}
          error={error}
          filterItemGroups={filterItemGroups}
          renderGroupMemberSelector={renderGroupMemberSelector}
          onIdChange={handleDraftIdChange}
          onDescriptionChange={handleDraftDescriptionChange}
          onMemberToggle={handleMemberToggle}
          onApplySelection={handleApplySelection}
          onSave={handleSave}
          onCancel={handleCancel}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <DataTable
          title={itemLabelPlural}
          tableId={dataType === DataType.SHIFT_TYPES ? "shift-types" : dataType}
          columns={itemColumns}
          data={items}
          onReorder={mode === Mode.INLINE_EDITING || itemsReadOnly ? undefined : handleReorderItems}
          getRowClassName={(item) => item.isAutoGenerated ? 'bg-blue-50 border-blue-200 non-draggable' : ''}
          headerAction={itemTableHeaderAction}
        />

        <DataTable
          title={itemLabelPlural + t(" Groups")}
          tableId={`${dataType === DataType.SHIFT_TYPES ? "shift-types" : dataType}-groups`}
          columns={groupColumns}
          data={groups}
          onReorder={mode === Mode.INLINE_EDITING || groupsReadOnly ? undefined : handleReorderGroups}
          getRowClassName={(group) => group.isAutoGenerated ? 'bg-blue-50 border-blue-200 non-draggable' : ''}
        />
      </div>
    </div>
  );
}
