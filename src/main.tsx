import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ThemeProvider, applySavedTheme } from "./theme";
import { DialogHost } from "./lib/dialog";
import "./index.css";

applySavedTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <App />
      <DialogHost />
    </ThemeProvider>
  </StrictMode>
);
