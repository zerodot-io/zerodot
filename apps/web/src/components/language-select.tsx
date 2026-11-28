// SPDX-License-Identifier: AGPL-3.0-only
import { LanguageSquareIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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
        <HugeiconsIcon icon={LanguageSquareIcon} className="size-4" />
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
