'use client';

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type InstallResult = 'accepted' | 'dismissed' | 'unavailable';
const InstallContext = createContext<{
  installed: boolean;
  available: boolean;
  pending: boolean;
  requestInstall: () => Promise<InstallResult>;
} | null>(null);

// Capture the browser's optional install prompt once, across client-side routes.
// No service worker, persistent storage, or authenticated data is involved.
export function PwaInstallProvider({ children }: { children: ReactNode }) {
  const promptRef = useRef<InstallPromptEvent | null>(null);
  const [available, setAvailable] = useState(false);
  const [pending, setPending] = useState(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const displayMode = window.matchMedia('(display-mode: standalone)');
    const updateDisplayMode = () => setInstalled(displayMode.matches || (window.navigator as Navigator & { standalone?: boolean }).standalone === true);
    const capturePrompt = (event: Event) => {
      event.preventDefault();
      promptRef.current = event as InstallPromptEvent;
      setAvailable(true);
    };
    const completeInstall = () => {
      promptRef.current = null;
      setAvailable(false);
      setInstalled(true);
    };
    updateDisplayMode();
    displayMode.addEventListener?.('change', updateDisplayMode);
    window.addEventListener('beforeinstallprompt', capturePrompt);
    window.addEventListener('appinstalled', completeInstall);
    return () => {
      displayMode.removeEventListener?.('change', updateDisplayMode);
      window.removeEventListener('beforeinstallprompt', capturePrompt);
      window.removeEventListener('appinstalled', completeInstall);
    };
  }, []);

  async function requestInstall(): Promise<InstallResult> {
    const event = promptRef.current;
    if (!event) return 'unavailable';
    // A BeforeInstallPromptEvent is single-use. Invoke only on a user gesture.
    promptRef.current = null;
    setAvailable(false);
    setPending(true);
    try {
      await event.prompt();
      return (await event.userChoice).outcome;
    } catch {
      return 'unavailable';
    } finally {
      setPending(false);
    }
  }

  return <InstallContext.Provider value={{ installed, available, pending, requestInstall }}>{children}</InstallContext.Provider>;
}

export function InstallAppControl() {
  const install = useContext(InstallContext);
  const [showInstructions, setShowInstructions] = useState(false);
  const instructionsId = useId();

  if (!install || install.installed) return null;

  async function handleInstall() {
    if (!install) return;
    if (install.available) {
      setShowInstructions(false);
      if (await install.requestInstall() !== 'accepted') setShowInstructions(true);
    } else {
      setShowInstructions(value => !value);
    }
  }

  return (
    <div className="rounded-xl border bg-card p-3 text-left sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">Install TFK app</p>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">Open TFK directly from your home screen.</p>
        </div>
        <button type="button" onClick={handleInstall} disabled={install.pending} aria-expanded={showInstructions} aria-controls={instructionsId} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border bg-background px-3 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20 disabled:opacity-55">{install.pending ? 'Opening…' : 'Install app'}</button>
      </div>
      <div id={instructionsId} hidden={!showInstructions} className="mt-3 border-t pt-3 text-xs leading-5 text-muted-foreground">
        <p className="font-semibold text-foreground">Install from your browser</p>
        <ul className="mt-2 grid gap-1.5">
          <li><strong className="text-foreground">iPhone or iPad:</strong> In Safari, open Share, choose Add to Home Screen, enable Open as Web App if offered, then Add.</li>
          <li><strong className="text-foreground">Android:</strong> In Chrome, open the menu and choose Install app or Add to Home screen.</li>
          <li><strong className="text-foreground">Computer:</strong> In Chrome or Edge, look for the install icon in the address bar or the browser menu.</li>
        </ul>
        <p className="mt-2">Installation options depend on your browser. An internet connection is still required to use TFK.</p>
      </div>
    </div>
  );
}
