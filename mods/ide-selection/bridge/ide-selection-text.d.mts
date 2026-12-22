import type { IdeSelection } from "../types";

export declare const fileNameOf: (filePath: string) => string;
export declare const ideSelectionLabel: (selection: IdeSelection) => string;
export declare const ideSelectionNote: (selection: IdeSelection, ideName: string) => string;
export declare const ideSelectionSentNote: (selection: IdeSelection, ideName: string) => string;
export declare const ideSelectionContext: (selection: IdeSelection | null) => string | null;
