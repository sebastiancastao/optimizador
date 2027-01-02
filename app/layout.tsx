import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import "./globals.css";
import "./parallel.css";
import "./handwriting.css";
import "./analysis.css";
import "./insights.css";
import "./clients.css";
import "./ai.css";
import "./patterns.css";
import "./agent-parallel.css";
import "./wellbeing.css";
import "./system-view.css";
import "./bottlenecks.css";
import "./projects.css";
import "./wellbeing-history.css";
import "./plans.css";
import "./knowledge.css";

export const metadata: Metadata = {
  title: "Pulso · Productividad personal",
  description: "Registra tu tiempo, fija la hora meta de tus tareas y descubre qué puedes automatizar con IA.",
  icons: { icon: "/pulso.png" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
