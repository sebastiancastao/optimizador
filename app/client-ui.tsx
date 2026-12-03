"use client";

import { createContext, type CSSProperties, type ReactNode, useContext } from "react";
import { type ClientColor, clientInfo, clientPalette, type ClientRegistry } from "./clients";
import { clientOf, type Task, taskMeta } from "./tasks";

/** The saved clients, so any component can color a client the same way. */
export const ClientsContext = createContext<ClientRegistry>({});

export function clientStyle(color: ClientColor): CSSProperties {
  const { color: main, soft } = clientPalette[color];
  return { "--client": main, "--client-soft": soft } as CSSProperties;
}

export function useClient(name: string) {
  return clientInfo(name, useContext(ClientsContext));
}

/** The client's name on its color. */
export function ClientTag({ name, className = "" }: { name: string; className?: string }) {
  const client = useClient(name);
  return <span className={"client-tag " + className} style={clientStyle(client.color)}><i aria-hidden="true" />{client.name}</span>;
}

export function ClientDot({ name }: { name: string }) {
  const client = useClient(name);
  return <i className="client-dot" aria-hidden="true" style={clientStyle(client.color)} />;
}

/** Client (on its color), then "Agente de IA · Categoría". */
export function TaskSubtitle({ task, children }: { task: Task; children?: ReactNode }) {
  const client = clientOf(task);
  return (
    <small className="task-subtitle">
      {client && <ClientTag name={client} />}
      <span>{taskMeta(task)}</span>
      {children}
    </small>
  );
}
