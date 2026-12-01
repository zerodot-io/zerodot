// SPDX-License-Identifier: AGPL-3.0-only
import { ComputerIcon, Moon02Icon, Sun03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@zerodot/ui";
import { m } from "../lib/i18n";
import { isTheme, type Theme, themes, useTheme } from "../lib/theme";

const icons: Record<Theme, IconSvgElement> = {
  light: Sun03Icon,
  dark: Moon02Icon,
  system: ComputerIcon,
};

function label(theme: Theme): string {
  if (theme === "light") return m.theme_light();
  if (theme === "dark") return m.theme_dark();
  return m.theme_system();
}

/** An icon button with a theme menu, for a page corner. */
export function ThemeMenu({ className }: { className?: string }) {
  const [theme, setTheme] = useTheme();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" className={className} />}
        aria-label={m.nav_theme()}
        title={m.nav_theme()}
      >
        <HugeiconsIcon icon={icons[theme]} className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(value) => isTheme(value) && setTheme(value)}
        >
          {themes.map((t) => (
            <DropdownMenuRadioItem key={t} value={t}>
              <HugeiconsIcon icon={icons[t]} className="size-4" />
              {label(t)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A submenu for an account menu. */
export function ThemeSubmenu() {
  const [theme, setTheme] = useTheme();
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <HugeiconsIcon icon={icons[theme]} className="size-4" />
        {m.nav_theme()}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(value) => isTheme(value) && setTheme(value)}
        >
          {themes.map((t) => (
            <DropdownMenuRadioItem key={t} value={t}>
              {label(t)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** A select for a sheet. */
export function ThemeSelect({ className }: { className?: string }) {
  const [theme, setTheme] = useTheme();
  return (
    <Select
      value={theme}
      items={themes.map((t) => ({ value: t, label: label(t) }))}
      onValueChange={(value) => isTheme(value) && setTheme(value)}
    >
      <SelectTrigger className={className} aria-label={m.nav_theme()}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {themes.map((t) => (
          <SelectItem key={t} value={t}>
            {label(t)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
