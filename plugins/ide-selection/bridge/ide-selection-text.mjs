import { SELECTION_CHARACTER_LIMIT } from "./ide-selection-bridge-contract.mjs";

export const fileNameOf = (filePath) => filePath.split(/[\\/]/).pop() || filePath;

const selectionLinesOf = (selection) => {
  const selectionLineCount = selection.lineEnd - selection.lineStart + 1;
  return `${selectionLineCount} ${selectionLineCount === 1 ? "line" : "lines"}`;
};

const selectionPlaceOf = (selection, ideName) =>
  `${selectionLinesOf(selection)} from ${selection.displayPath} in ${ideName}`;

export const ideSelectionLabel = (selection) =>
  selection.isEmpty
    ? `⧉ In ${fileNameOf(selection.filePath)}`
    : `⧉ ${selectionLinesOf(selection)} selected · ${fileNameOf(selection.filePath)}`;

export const ideSelectionNote = (selection, ideName) => `⧉ Selected ${selectionPlaceOf(selection, ideName)}`;

export const ideSelectionSentNote = (selection, ideName) =>
  `⧉ Sent with your last message: ${selectionPlaceOf(selection, ideName)}`;

export const ideSelectionContext = (selection) => {
  if (!selection?.filePath) {
    return null;
  }
  if (selection.isEmpty) {
    return `The user opened the file ${selection.filePath} in the IDE. This may or may not be related to the current task.`;
  }
  const selectionText =
    selection.text.length > SELECTION_CHARACTER_LIMIT
      ? `${selection.text.slice(0, SELECTION_CHARACTER_LIMIT)}\n... (truncated)`
      : selection.text;
  return `The user selected the lines ${selection.lineStart} to ${selection.lineEnd} from ${selection.filePath}:\n${selectionText}\n\nThis may or may not be related to the current task.`;
};
