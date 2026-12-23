/**
 * The help text, laid out to the terminal: at most 100 columns (and 100 in a pipe), at least 40.
 * Lines break only at spaces. When the description column would be under 30 wide, each
 * description goes under its command, four spaces in.
 */
/** The width to lay out at: the terminal's columns, at most 100 and at least 40; 100 in a pipe. */
export declare const screenWidth: (stream?: {
    columns?: number;
}) => number;
/** Words in lines up to `width` wide. A word longer than a line keeps a line of its own. */
export declare function wrapWords(text: string, width: number): string[];
export declare function helpText(width?: number): string;
