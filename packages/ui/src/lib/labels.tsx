import * as React from "react";

/** The fixed text inside the UI components, for example the name of a close button. */
export type UiLabels = {
  close: string;
  loading: string;
  showOptions: string;
  search: string;
};

const defaultLabels: UiLabels = {
  close: "Close",
  loading: "Loading",
  showOptions: "Show options",
  search: "Search",
};

const UiLabelsContext = React.createContext<UiLabels>(defaultLabels);

/** The app gives translated text here. Without it, the components use English. */
function UiLabelsProvider({ labels, children }: { labels: UiLabels; children: React.ReactNode }) {
  return <UiLabelsContext.Provider value={labels}>{children}</UiLabelsContext.Provider>;
}

function useUiLabels(): UiLabels {
  return React.useContext(UiLabelsContext);
}

export { UiLabelsProvider, useUiLabels };
