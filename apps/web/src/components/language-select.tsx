// SPDX-License-Identifier: AGPL-3.0-only
import { LanguagesIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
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
import { changeLocale, getLocale, type Locale, localeName, locales, m } from "../lib/i18n";

function isLocale(value: string): value is Locale {
  return locales.some((locale) => locale === value);
}

/** A submenu for an account menu. A pick saves the locale and reloads the page. */
export function LanguageMenu() {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <HugeiconsIcon icon={LanguagesIcon} className="size-4" />
        {m.language_picker_label()}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup
          value={getLocale()}
          onValueChange={(value) => isLocale(value) && void changeLocale(value)}
        >
          {locales.map((locale) => (
            <DropdownMenuRadioItem key={locale} value={locale}>
              {localeName(locale)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** An icon button with a locale menu, for a page corner. A pick saves the locale and reloads the page. */
export function LanguageButton({ className }: { className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" className={className} />}
        aria-label={m.language_picker_label()}
        title={m.language_picker_label()}
      >
        <HugeiconsIcon icon={LanguagesIcon} className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={getLocale()}
          onValueChange={(value) => isLocale(value) && void changeLocale(value)}
        >
          {locales.map((locale) => (
            <DropdownMenuRadioItem key={locale} value={locale}>
              {localeName(locale)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A select for a page or a sheet. A pick saves the locale and reloads the page. */
export function LanguageSelect({ id, className }: { id?: string; className?: string }) {
  return (
    <Select
      value={getLocale()}
      items={locales.map((locale) => ({ value: locale, label: localeName(locale) }))}
      onValueChange={(value) => value && isLocale(value) && void changeLocale(value)}
    >
      <SelectTrigger id={id} className={className} aria-label={m.language_picker_label()}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {locales.map((locale) => (
          <SelectItem key={locale} value={locale}>
            {localeName(locale)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
