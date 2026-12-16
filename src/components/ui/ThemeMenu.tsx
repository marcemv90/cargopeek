import { DeviceDesktopIcon, MoonIcon, SunIcon } from '@primer/octicons-react';
import { useState } from 'react';
import { applyTheme, currentTheme } from '../../lib/theme';
import type { ThemeMode } from '../../lib/theme';
import { SelectMenu } from './SelectMenu';
import type { MenuOption } from './SelectMenu';

const row = (icon: React.ReactNode, text: string) => <span className="menu-row">{icon}{text}</span>;

const OPTIONS: MenuOption[] = [
  { value: 'auto', label: row(<DeviceDesktopIcon />, 'Device'), search: 'device system auto' },
  { value: 'light', label: row(<SunIcon />, 'Light'), search: 'light' },
  { value: 'dark', label: row(<MoonIcon />, 'Dark'), search: 'dark' },
];

const ICONS: Record<ThemeMode, React.ReactNode> = { auto: <DeviceDesktopIcon />, light: <SunIcon />, dark: <MoonIcon /> };

export function ThemeMenu() {
  const [mode, setMode] = useState<ThemeMode>(currentTheme);
  return (
    <SelectMenu
      value={mode}
      options={OPTIONS}
      ariaLabel="Color theme"
      align="right"
      icon={ICONS[mode]}
      onChange={(value) => { const next = value as ThemeMode; applyTheme(next); setMode(next); }}
    />
  );
}
