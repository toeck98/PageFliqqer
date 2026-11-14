// Installationshinweis (FR-108): Im Browser-Tab zeigt die App einen ausblendbaren Hinweis
// "Zum Home-Bildschirm". Reine Entscheidung; die Umgebung wird eingespeist.

export interface InstallEnvironment {
	/** App läuft als installierte Vollbild-App (display-mode standalone oder navigator.standalone). */
	standalone: boolean;
	/** Nutzer hat den Hinweis ausgeblendet. */
	dismissed: boolean;
}

export function showInstallHint({ standalone, dismissed }: InstallEnvironment): boolean {
	return !standalone && !dismissed;
}

/** Läuft die App als installierte Vollbild-App? (iPadOS: navigator.standalone, sonst display-mode.) */
export function detectStandalone(): boolean {
	if (typeof window === 'undefined') return false;
	const legacy = (navigator as Navigator & { standalone?: boolean }).standalone === true;
	return legacy || matchMedia('(display-mode: standalone)').matches;
}
