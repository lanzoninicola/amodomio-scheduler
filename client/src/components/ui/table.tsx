import * as React from 'react';
import {cn} from './utils.js';
export const Table=({className,...p}:React.ComponentProps<'table'>)=><table className={cn('w-full text-sm text-left',className)} {...p}/>;
export const TableHeader=(p:React.ComponentProps<'thead'>)=><thead {...p}/>;
export const TableBody=(p:React.ComponentProps<'tbody'>)=><tbody {...p}/>;
export const TableRow=(p:React.ComponentProps<'tr'>)=><tr {...p}/>;
export const TableHead=({className,...p}:React.ComponentProps<'th'>)=><th className={cn('px-4 py-3 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900',className)} {...p}/>;
export const TableCell=({className,...p}:React.ComponentProps<'td'>)=><td className={cn('px-4 py-3 border-t border-slate-200 dark:border-slate-800 align-middle',className)} {...p}/>;
