// Valores de aparência (US-3.18): listas fechadas e validação do que vem do banco/sync

export const FOLDER_COLORS = ['#0D9488', '#2563EB', '#7C3AED', '#DB2777', '#DC2626', '#EA580C', '#CA8A04', '#16A34A', '#475569'];
export const FOLDER_ICONS = ['folder', 'briefcase', 'home', 'credit-card', 'heart', 'star', 'book', 'shopping-bag', 'globe', 'lock', 'users', 'monitor'];

export const LAUNCHER_ICONS: { id: string; label: string; color: string }[] = [
  { id: 'Teal', label: 'Verde-azulado (padrão)', color: '#0D9488' },
  { id: 'Night', label: 'Noite', color: '#111827' },
  { id: 'Indigo', label: 'Índigo', color: '#4338CA' },
  { id: 'Rose', label: 'Rosa', color: '#BE123C' },
];

/** Cor válida para pasta (o valor vem do banco/sync: só aceita hexadecimal). */
export const safeColor = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : FOLDER_COLORS[0]);
export const safeFolderIcon = (i: unknown) => (typeof i === 'string' && FOLDER_ICONS.includes(i) ? i : 'folder');
