import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { CaptainProvider } from "./context/CaptainContext";
import "./styles/captain.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CaptainProvider>
      <App />
    </CaptainProvider>
  </React.StrictMode>,
);
