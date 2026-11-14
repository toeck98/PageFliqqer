// Gemeinsame Klassen für Schaltflächen und Links in Schaltflächenform. Mindestens 44 pt hoch (NFR-10).

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';

const base =
	'inline-flex min-h-touch min-w-touch items-center justify-center gap-2 rounded-lg px-4 py-2 text-base font-medium ' +
	'no-underline transition-colors disabled:pointer-events-none disabled:opacity-50';

const variants: Record<ButtonVariant, string> = {
	primary: 'bg-primary text-primary-foreground hover:opacity-90',
	secondary: 'border border-border bg-card text-foreground hover:bg-muted',
	ghost: 'text-foreground hover:bg-muted',
	destructive: 'bg-destructive text-destructive-foreground hover:opacity-90'
};

export function buttonClass(variant: ButtonVariant = 'primary'): string {
	return `${base} ${variants[variant]}`;
}
