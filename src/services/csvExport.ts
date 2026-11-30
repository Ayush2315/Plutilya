import { Platform } from 'react-native';
import * as SQLite from 'expo-sqlite';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { Expense } from '../types/models';

const DB_NAME = 'plutilya.db';

export interface CsvExportResult {
  exported: boolean;
  count: number;
  filename?: string;
  message: string;
}

/** RFC-4180 CSV field escaping. */
function escapeCsvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatLocalDateStamp(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Exports all expenses (newest first) to a cache CSV file and opens the OS share sheet.
 */
export async function exportExpensesToCsv(): Promise<CsvExportResult> {
  const db = await SQLite.openDatabaseAsync(DB_NAME);
  const rows = await db.getAllAsync<Expense>(
    `SELECT * FROM expenses ORDER BY timestamp DESC, id DESC`,
  );

  if (rows.length === 0) {
    return {
      exported: false,
      count: 0,
      message: 'No expenses to export yet. Add an expense first!',
    };
  }

  const header = 'ID,Date,Amount (INR),Merchant,App,Category,Source,Notes';
  const csvLines = rows.map((row) =>
    [
      escapeCsvField(row.id),
      escapeCsvField(row.timestamp),
      escapeCsvField(row.amount.toFixed(2)),
      escapeCsvField(row.merchant),
      escapeCsvField(row.app_name ?? ''),
      escapeCsvField(row.category),
      escapeCsvField(row.source),
      escapeCsvField(row.notes ?? ''),
    ].join(','),
  );

  const csvContent = [header, ...csvLines].join('\r\n');
  const filename = `plutilya_expenses_${formatLocalDateStamp(new Date())}.csv`;

  if (Platform.OS === 'web') {
    if (typeof document === 'undefined' || typeof Blob === 'undefined') {
      return {
        exported: false,
        count: rows.length,
        filename,
        message: 'Browser download API is unavailable in this environment.',
      };
    }

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    return {
      exported: true,
      count: rows.length,
      filename,
      message: `Downloaded ${filename} (${rows.length} expense${rows.length === 1 ? '' : 's'}).`,
    };
  }

  const file = new File(Paths.cache, filename);
  file.create({ intermediates: true, overwrite: true });
  await file.write(csvContent);

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    return {
      exported: false,
      count: rows.length,
      filename,
      message: `Sharing is not available on this device. File written to ${filename}.`,
    };
  }

  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/csv',
    dialogTitle: 'Export Plutilya Expenses',
    UTI: 'public.comma-separated-values-text',
  });

  return {
    exported: true,
    count: rows.length,
    filename,
    message: `Exported ${rows.length} expense${rows.length === 1 ? '' : 's'} to ${filename}.`,
  };
}
