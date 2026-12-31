'use client';

import type { UniconComponent } from '@iconscout/react-unicons';
import { UilBrightness, UilDesktop, UilMoon, UilMoonEclipse, UilSun } from '@iconscout/react-unicons';
import { Button, Text, useMantineColorScheme } from '@mantine/core';
import { useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';

import { applyStoredMode, nextMode, parseMode, schemeFor, themeModes, themeStorageKey } from '../lib/theme-mode';
import type { ThemeMode } from '../lib/theme-mode';
import { themeButton, themeButtonLabel, themeLabel, themeText } from '../styles/layout.css';

/**
 * One icon per mode: the desktop for auto, which follows the system; an eclipse and a moon for black and dark; a sun and a brighter sun for light and white. The name stays beside it so the modes are told apart at a glance.
 */
const modeIcons = {
  auto: UilDesktop,
  black: UilMoonEclipse,
  dark: UilMoon,
  light: UilSun,
  white: UilBrightness,
} satisfies Record<ThemeMode, UniconComponent>;

const changeEvent = 'site-theme-change';
const darkQuery = '(prefers-color-scheme: dark)';

/**
 * Watches everything that can change the mode: the control itself, another tab, and the operating system's preference while the mode is auto.
 * @param onChange - Called after the page has been updated to match.
 * @returns A function that stops watching.
 */
function subscribe(onChange: () => void): () => void {
  const sync = (): void => {
    applyStoredMode();
    onChange();
  };
  const query = window.matchMedia(darkQuery);
  window.addEventListener('storage', sync);
  window.addEventListener(changeEvent, onChange);
  query.addEventListener('change', sync);

  return (): void => {
    window.removeEventListener('storage', sync);
    window.removeEventListener(changeEvent, onChange);
    query.removeEventListener('change', sync);
  };
}

function currentMode(): ThemeMode {
  return parseMode(window.localStorage.getItem(themeStorageKey)) ?? 'auto';
}

/**
 * The control in the top bar. Each press moves to the next mode (auto, black, dark, light, white), stores it so it persists, and applies it at once. Every mode's icon and name are in the button and the root element's mode attribute picks the one that shows, so the right word is there from the first paint; the label says what the next press does.
 * @returns The button.
 */
export function ThemeToggle(): ReactElement {
  const mode = useSyncExternalStore(subscribe, currentMode, (): ThemeMode => 'auto');
  const { setColorScheme } = useMantineColorScheme();
  const next = nextMode(mode);

  return (
    <Button
      aria-label={`Theme: ${mode}. Switch to ${next}.`}
      classNames={{ label: themeButtonLabel, root: themeButton }}
      color="gray"
      onClick={() => {
        window.localStorage.setItem(themeStorageKey, next);
        /* Mantine keeps its own copy of the scheme for its components, so it is told the scheme the new mode implies. */
        setColorScheme(next === 'auto' ? 'auto' : schemeFor(next, false));
        applyStoredMode();
        window.dispatchEvent(new Event(changeEvent));
      }}
      size="compact-sm"
      title={`Theme: ${mode}. Switch to ${next}.`}
      type="button"
      variant="subtle"
    >
      {themeModes.map((name) => {
        const Icon = modeIcons[name];

        return (
          <span className={themeLabel} data-mode={name} key={name}>
            <Icon aria-hidden size={18} />
            <Text className={themeText} component="span" inherit>{name}</Text>
          </span>
        );
      })}
    </Button>
  );
}
