import { bottleneckStats } from "./bottlenecks";
import { DAY } from "./day";
import { habitOf } from "./patterns";
import type { KnowledgeArea, StudyTopic, TopicStatus } from "./plans";
import { productivity } from "./productivity";
import { qualityLinks, qualityState } from "./quality";
import { reworkStats } from "./reworks";
import {
  type BottleneckCause, clientNames, clientOf, dayKey, elapsed, fromLocalTime, isAgentTask, isExampleTask, newSubtask, plainText, type ReworkCause, statusOf, type Task, type TaskFields,
} from "./tasks";

// What to study next. Pulso looks at the kind of work you do for each client and where it goes wrong, and matches it with
// a small catalog of concepts. Every suggestion says which of your tasks it comes from, and comes with something to practice on them.

const minute = 60_000;
/** How far back the tasks count as evidence. */
export const EVIDENCE_DAYS = 60;
/** Studying this much in two weeks is a full score. */
export const STUDY_TARGET = 120;
export const STUDY_DAYS = 14;

export const areaLabels: Record<KnowledgeArea, string> = {
  dev: "Programación y vibe coding", mobile: "Apps móviles", seo: "SEO, IA y PR digital", system: "Forma de trabajar", other: "Otros temas",
};
export const topicStatusLabels: Record<TopicStatus, string> = { queue: "Por estudiar", learning: "Estudiando", applied: "Aplicado", known: "Ya lo domino" };

type Track = Exclude<KnowledgeArea, "other">;
const trackWords: Record<Exclude<Track, "system">, RegExp> = {
  dev: /\b(desarroll\w*|develop\w*|apps?|software|codigo|code|program\w*|api|bugs?|fix(?:es)?|deploy\w*|vibe ?coding|base de datos|migracion\w*|payroll|paystub\w*)\b/,
  mobile: /\b(ios|android|app store|testflight|play store)\b/,
  seo: /\b(seo|keywords?|pr digital|digital pr|search console|backlinks?|posicionamiento|contenidos?|articulos?|blogs?)\b/,
};
const plain = (text: string) => plainText({ title: text, description: "" }).trim();

type Concept = {
  id: string; area: Track; title: string; what: string; concepts: string[];
  /** Words in your tasks that show this is part of your work. */
  seen?: RegExp;
  bottlenecks?: BottleneckCause[]; reworks?: ReworkCause[];
  /** Matters more the more agents do. «review»: and the more of their work nobody checked. */
  agents?: "work" | "review";
  base: number; after?: string; minutes: number;
  practice: { title: string; minutes: number; steps: string[] };
  check: string; sources: { title: string; url: string }[];
};

const catalog: Concept[] = [
  {
    id: "review", area: "dev", title: "Leer y revisar el código que escribe un agente", base: 0.8, agents: "review", reworks: ["agent", "error"], minutes: 40,
    what: "No hace falta escribir todo el código, pero sí saber qué mirar en un cambio antes de aceptarlo.",
    concepts: ["Leer un diff", "Casos límite: vacío, cero, duplicado", "Errores que se tragan en silencio", "Permisos en el servidor, no solo en la pantalla", "Cambios que nadie pidió"],
    practice: { title: "Revisar el diff del último cambio de un agente", minutes: 30, steps: ["Abrir el diff completo y explicar cada archivo con tus palabras", "Pedir al agente que justifique lo que no entiendas", "Probar un caso vacío, uno duplicado y uno sin permiso", "Anotar lo que encontraste en una lista para la próxima revisión"] },
    check: "Errores que encuentras tú antes que el cliente.", sources: [{ title: "Guía de revisión de código de Google (inglés)", url: "https://google.github.io/eng-practices/review/" }],
  },
  {
    id: "tests", area: "dev", title: "Pruebas automáticas para no romper lo que ya funciona", base: 0.75, agents: "work", seen: /\b(fix(?:es)?|bugs?|emergenc\w*|error\w*|payroll|paystub\w*|nomina\w*|falso positivo)\b/, reworks: ["error", "agent"], minutes: 45,
    what: "Una prueba guarda el resultado correcto y avisa si un cambio, tuyo o de un agente, lo altera.",
    concepts: ["Prueba unitaria, de integración y de extremo a extremo", "Prueba de regresión: una por cada error corregido", "Datos de ejemplo fijos", "Qué no vale la pena probar"],
    practice: { title: "Crear la prueba de un error que ya corregiste", minutes: 45, steps: ["Elegir un error reciente y escribir el resultado correcto con números reales", "Pedir al agente una prueba que falle sin el arreglo", "Comprobar que pasa con el arreglo y falla al quitarlo", "Dejar el comando de pruebas en las instrucciones del agente"] },
    check: "Que ese error no vuelva y que cada arreglo nuevo traiga su prueba.", sources: [{ title: "La pirámide de pruebas, Martin Fowler (inglés)", url: "https://martinfowler.com/bliki/TestPyramid.html" }, { title: "Vitest: primeros pasos (inglés)", url: "https://vitest.dev/guide/" }, { title: "Playwright: primeros pasos (inglés)", url: "https://playwright.dev/docs/intro" }],
  },
  {
    id: "spec", area: "dev", title: "Especificar un cambio antes de pedírselo a la IA", base: 0.65, agents: "work", seen: /\b(requests?|solicitud\w*|pedidos?|cambios?)\b/, bottlenecks: ["info", "scope"], reworks: ["unclear", "changes", "incomplete", "agent"], minutes: 30,
    what: "El agente construye lo que escribes. Un pedido con ejemplos y criterios evita rondas de corrección.",
    concepts: ["Criterios de aceptación", "Ejemplos de entrada y salida", "Casos límite", "Qué no debe cambiar", "Dividir en pasos que se puedan probar"],
    practice: { title: "Escribir la ficha del próximo pedido antes de pasarlo al agente", minutes: 20, steps: ["Escribir para quién es y qué problema resuelve", "Añadir dos ejemplos con datos reales y su resultado", "Listar qué no debe cambiar", "Confirmar los criterios con quien lo pidió antes de empezar"] },
    check: "Cuántas rondas necesita cada pedido hasta quedar aprobado.", sources: [{ title: "Historias de usuario, Martin Fowler (inglés)", url: "https://martinfowler.com/bliki/UserStory.html" }],
  },
  {
    id: "context", area: "dev", title: "Dar contexto y límites a un agente de código", base: 0.6, agents: "work", reworks: ["agent", "unclear"], minutes: 35,
    what: "Un agente rinde según lo que sabe del proyecto y según cómo puede comprobar su propio trabajo.",
    concepts: ["Archivo de instrucciones del proyecto (CLAUDE.md, AGENTS.md)", "Pedir un plan antes del código", "Darle una forma de verificar", "Una tarea por conversación", "Permisos mínimos"],
    practice: { title: "Mejorar las instrucciones del proyecto para el agente", minutes: 30, steps: ["Anotar las tres correcciones que más repites", "Convertir cada una en una regla concreta", "Añadir los comandos para probar y compilar", "Probarlo con una tarea pequeña y ajustar"] },
    check: "Cuántas veces repites la misma corrección.", sources: [{ title: "Buenas prácticas de Claude Code (inglés)", url: "https://code.claude.com/docs/en/best-practices" }],
  },
  {
    id: "sql", area: "dev", title: "SQL para informes que cuadran", base: 0.45, seen: /\b(reports?|reportes?|informes?|unmatched|unbooked|declined|accounting|contab\w*|dashboards?)\b/, minutes: 45,
    what: "La mayoría de informes equivocados vienen de una unión que duplica filas, un vacío mal contado o una fecha en otra zona horaria.",
    concepts: ["JOIN y filas duplicadas", "GROUP BY y totales", "Valores NULL", "Zonas horarias y cortes de fecha", "Cuadrar contra una segunda fuente"],
    practice: { title: "Cuadrar un informe reciente con una segunda consulta", minutes: 40, steps: ["Elegir un informe entregado este mes", "Escribir o pedir otra consulta que calcule el total por otro camino", "Comparar totales y revisar tres filas a mano", "Guardar la comprobación junto al informe"] },
    check: "Diferencias encontradas antes de entregar.", sources: [{ title: "Tutorial de uniones de PostgreSQL (inglés)", url: "https://www.postgresql.org/docs/current/tutorial-join.html" }],
  },
  {
    id: "money", area: "dev", title: "Cálculos de dinero y nómina sin errores", base: 0.4, seen: /\b(payroll|paystub\w*|accounting|nomina\w*|factur\w*|pagos?|impuestos?|salario\w*)\b/, minutes: 35,
    what: "Con dinero, un centavo mal redondeado o un pago repetido es un error grave aunque la pantalla se vea bien.",
    concepts: ["Decimales exactos en vez de coma flotante", "Cuándo redondear", "Cortes de periodo y zonas horarias", "Operaciones que no se pagan dos veces (idempotencia)", "Transacciones"],
    practice: { title: "Comprobar a mano un recibo de pago contra el sistema", minutes: 40, steps: ["Elegir un caso normal, uno con horas extra y uno con ajuste", "Calcular cada uno en una hoja, paso a paso", "Comparar con lo que calcula la app", "Convertir los tres casos en pruebas automáticas"] },
    check: "Recibos que coinciden al centavo con tu cálculo.", sources: [{ title: "Por qué 0,1 + 0,2 no da 0,3 (inglés)", url: "https://0.30000000000000004.com/" }, { title: "Transacciones en PostgreSQL (inglés)", url: "https://www.postgresql.org/docs/current/tutorial-transactions.html" }],
  },
  {
    id: "security", area: "dev", title: "Permisos y seguridad de los datos", base: 0.5, seen: /\b(signatures?|firmas?|forms?|formularios?|uploads?|login|permisos?|credencial\w*|usuarios?|roles?)\b/, minutes: 45,
    what: "Quién puede ver, firmar o subir cada cosa se decide en el servidor y en la base de datos. Los agentes suelen olvidarlo.",
    concepts: ["Autenticación y autorización", "Reglas por fila (RLS)", "Validar lo que entra: formularios y archivos", "Claves y secretos fuera del código", "Registro de quién hizo qué"],
    practice: { title: "Probar qué ve cada rol en una pantalla sensible", minutes: 40, steps: ["Listar los roles y qué debería ver cada uno", "Entrar con el rol más limitado e intentar abrir datos ajenos", "Repetir la petición directamente, sin la pantalla", "Crear una tarea por cada fallo encontrado"] },
    check: "Accesos indebidos encontrados y cerrados.", sources: [{ title: "OWASP Top 10 (inglés)", url: "https://owasp.org/www-project-top-ten/" }, { title: "Reglas por fila en Supabase (inglés)", url: "https://supabase.com/docs/guides/database/postgres/row-level-security" }],
  },
  {
    id: "debug", area: "dev", title: "Reproducir, depurar y vigilar errores", base: 0.45, seen: /\b(emergenc\w*|urgente|fix(?:es)?|bugs?|falso positivo|fall[oa]s?|errores)\b/, bottlenecks: ["skill"], minutes: 35,
    what: "Antes de arreglar hay que reproducir. Así distingues un error real de un falso aviso y no arreglas lo que no está roto.",
    concepts: ["Pasos mínimos para reproducir", "Una hipótesis a la vez", "Leer la traza y los registros", "Alertas que avisan antes que el cliente"],
    practice: { title: "Crear la plantilla para recibir reportes de errores", minutes: 25, steps: ["Pedir usuario, hora, pasos, resultado esperado y captura", "Probarla con el último reporte recibido", "Comprobar si el error queda en los registros de la app", "Compartirla con quien suele reportar"] },
    check: "Minutos desde que llega un aviso hasta saber si es real.", sources: [{ title: "Documentación de Sentry (inglés)", url: "https://docs.sentry.io/" }],
  },
  {
    id: "git", area: "dev", title: "Git para trabajar con agentes sin miedo", base: 0.45, agents: "work", minutes: 40,
    what: "Con ramas y cambios pequeños puedes dejar que un agente pruebe algo y deshacerlo en segundos.",
    concepts: ["Una rama por tarea", "Commits pequeños", "Comparar y revertir", "Carpetas de trabajo paralelas (worktrees)", "Solicitudes de cambio (pull requests)"],
    practice: { title: "Hacer la próxima tarea del agente en su propia rama", minutes: 25, steps: ["Crear la rama antes de pedir el cambio", "Revisar el diff antes de unirla", "Practicar revertir un cambio en una rama de prueba"] },
    check: "Cuánto tardas en volver a la última versión que funcionaba.", sources: [{ title: "Pro Git en español", url: "https://git-scm.com/book/es/v2" }],
  },
  {
    id: "architecture", area: "dev", title: "Arquitectura de una app que ya es grande", base: 0.35, seen: /\b(diagram\w*|legacy|lecacy|refactor\w*|arquitectur\w*|modulos?)\b/, after: "tests", minutes: 45,
    what: "Saber qué parte hace qué permite pedir cambios pequeños y prever qué más se puede romper.",
    concepts: ["Módulos y límites", "Flujo de los datos de punta a punta", "Deuda técnica", "Configuración separada del código"],
    practice: { title: "Dibujar el recorrido de un dato importante por la app", minutes: 40, steps: ["Elegir un dato: por ejemplo, unas horas trabajadas hasta el recibo", "Anotar cada pantalla, función y tabla por la que pasa", "Marcar dónde se valida y dónde se podría perder", "Guardar el mapa junto al código para el agente"] },
    check: "Cambios que rompen algo que no esperabas.", sources: [{ title: "The Twelve-Factor App en español", url: "https://12factor.net/es/" }],
  },
  {
    id: "migrations", area: "dev", title: "Cambiar la base de datos sin romper producción", base: 0.3, seen: /\b(migracion\w*|migrations?|base de datos|database|tablas?|legacy|lecacy)\b/, after: "git", minutes: 35,
    what: "El código se revierte fácil; los datos borrados no. Cada cambio de estructura necesita un camino de vuelta.",
    concepts: ["Migraciones en archivos", "Copia de seguridad y restauración", "Cambios en dos pasos", "Entorno de pruebas"],
    practice: { title: "Ensayar la restauración de una copia de seguridad", minutes: 45, steps: ["Averiguar dónde están las copias y de cuándo es la última", "Restaurar una en un entorno de prueba", "Comparar el número de registros", "Anotar los pasos y cuánto tardó"] },
    check: "Saber en cuántos minutos recuperarías los datos.", sources: [{ title: "Migraciones en Supabase (inglés)", url: "https://supabase.com/docs/guides/deployment/database-migrations" }],
  },
  {
    id: "ci", area: "dev", title: "Comprobaciones automáticas en cada cambio", base: 0.3, agents: "work", after: "tests", minutes: 35,
    what: "Las pruebas solo protegen si se ejecutan siempre, también cuando tienes prisa.",
    concepts: ["Integración continua", "Compilar, revisar tipos y probar", "Bloquear la unión si algo falla", "Versión previa para probar"],
    practice: { title: "Hacer que las pruebas corran solas en cada cambio", minutes: 45, steps: ["Pedir al agente un flujo que compile y pruebe", "Romper una prueba a propósito y ver que lo bloquea", "Activar la regla en la rama principal"] },
    check: "Cambios con fallos que se detienen antes de publicarse.", sources: [{ title: "GitHub Actions (inglés)", url: "https://docs.github.com/en/actions" }],
  },
  {
    id: "foundations", area: "dev", title: "Bases de TypeScript y React para entender lo que genera la IA", base: 0.4, bottlenecks: ["skill"], minutes: 45,
    what: "No para escribirlo de memoria, sino para leerlo, preguntar mejor y notar cuándo el agente se equivoca.",
    concepts: ["Tipos", "Estado y propiedades", "Funciones asíncronas y errores", "Cliente y servidor", "Efectos"],
    practice: { title: "Explicar por escrito un componente de tu propia app", minutes: 30, steps: ["Elegir una pantalla que uses a menudo", "Anotar qué datos recibe, qué guarda y qué envía", "Preguntar al agente solo lo que no puedas explicar", "Corregir tu explicación"] },
    check: "Cuánto de un diff puedes explicar sin ayuda.", sources: [{ title: "Aprende React (inglés)", url: "https://react.dev/learn" }, { title: "Manual de TypeScript (inglés)", url: "https://www.typescriptlang.org/docs/handbook/intro.html" }],
  },
  {
    id: "release", area: "mobile", title: "Publicar en iOS sin bloqueos de cuenta", base: 0.6, seen: trackWords.mobile, bottlenecks: ["tool"], minutes: 40,
    what: "Una cuenta bloqueada detiene todas las entregas. Conviene conocer las reglas y no depender de una sola persona o cuenta.",
    concepts: ["Reglas de revisión del App Store", "Cuenta de organización, del cliente", "Roles y accesos", "Certificados y firma", "Cómo apelar un bloqueo"],
    practice: { title: "Hacer la lista de control antes de enviar una app a revisión", minutes: 35, steps: ["Revisar las reglas que afectan a tu app", "Comprobar de quién es la cuenta y quién más tiene acceso", "Anotar vencimientos de certificados", "Guardar los pasos para apelar"] },
    check: "Días perdidos por rechazos o bloqueos.", sources: [{ title: "Reglas de revisión del App Store (inglés)", url: "https://developer.apple.com/app-store/review/guidelines/" }],
  },
  {
    id: "ai-search", area: "seo", title: "Aparecer en las respuestas de la búsqueda con IA", base: 0.7, seen: /\b(busquedas? (?:de|con) ia|ai overviews?|ai search|aeo|geo|chatgpt|perplexity|llms?)\b/, minutes: 40,
    what: "Los buscadores con IA citan páginas claras, con respuestas directas y marcas que otros sitios mencionan.",
    concepts: ["Qué recomienda Google para sus funciones de IA", "Respuesta directa y datos propios", "Menciones de marca en otros sitios", "Medir visibilidad con las mismas preguntas"],
    practice: { title: "Medir una marca en 10 preguntas de búsqueda con IA", minutes: 45, steps: ["Escribir 10 preguntas reales de un cliente", "Anotar quién aparece y qué fuentes se citan", "Elegir una página para mejorar", "Repetir la medición en cuatro semanas"] },
    check: "Preguntas en las que la marca aparece o es citada.", sources: [{ title: "Funciones de IA y tu sitio, Google (inglés)", url: "https://developers.google.com/search/docs/appearance/ai-features" }],
  },
  {
    id: "digital-pr", area: "seo", title: "PR digital: historias que los medios quieren citar", base: 0.5, seen: /\b(pr digital|digital pr|prensa|periodistas?|backlinks?|link ?building)\b/, minutes: 40,
    what: "Los enlaces y menciones que duran salen de datos o historias útiles para un periodista, no de comprar enlaces.",
    concepts: ["Datos propios como noticia", "Lista de periodistas por tema", "Mensaje corto con el titular primero", "Reglas de Google sobre enlaces"],
    practice: { title: "Proponer una historia con datos propios de una marca", minutes: 45, steps: ["Buscar un dato que solo tenga esa marca", "Escribir el titular que usaría un medio", "Elegir cinco periodistas que cubran el tema", "Redactar un mensaje de menos de 120 palabras"] },
    check: "Respuestas y menciones por cada 10 mensajes.", sources: [{ title: "Políticas de spam de Google: enlaces (inglés)", url: "https://developers.google.com/search/docs/essentials/spam-policies" }],
  },
  {
    id: "entities", area: "seo", title: "Datos estructurados y entidades de marca", base: 0.35, seen: /\b(schema|estructurad\w*|entidad\w*|on ?page|tecnico)\b/, after: "ai-search", minutes: 35,
    what: "Ayudan a los buscadores a saber quién es la marca, qué ofrece y con qué se relaciona.",
    concepts: ["Organization, Product y FAQ en JSON-LD", "Mismo nombre y datos en todos los sitios", "Validar el marcado"],
    practice: { title: "Revisar los datos estructurados de una página principal", minutes: 30, steps: ["Ver qué marcado tiene hoy", "Compararlo con lo que la página muestra", "Corregir la entidad de la organización", "Validarlo antes de publicar"] },
    check: "Páginas principales con marcado válido.", sources: [{ title: "Primeros pasos con Schema.org (inglés)", url: "https://schema.org/docs/gs.html" }],
  },
  {
    id: "measure-seo", area: "seo", title: "Medir el SEO con Search Console y GA4", base: 0.45, seen: /\b(metric\w*|kpis?|q[1-4]|reportes?|informes?|analytics|search console|ga4)\b/, minutes: 40,
    what: "Separar impresiones, clics y ventas permite decir qué funcionó y qué fue casualidad o temporada.",
    concepts: ["Impresiones, clics, CTR y posición", "Marca y no marca", "Comparar con el mismo periodo", "Conversión y no solo tráfico"],
    practice: { title: "Separar búsquedas de marca y no marca en un informe", minutes: 35, steps: ["Exportar las consultas de Search Console", "Separar las que incluyen la marca", "Comparar con el trimestre anterior", "Escribir una conclusión y una decisión"] },
    check: "Informes que terminan en una decisión.", sources: [{ title: "Informe de rendimiento de Search Console", url: "https://support.google.com/webmasters/answer/7576553" }],
  },
  {
    id: "local", area: "seo", title: "SEO local para negocios con zona de servicio", base: 0.3, seen: /\b(local|movers?|lawrenceville|braselton|canton|google business|resenas?)\b/, minutes: 35,
    what: "En servicios locales pesan la ficha del negocio, las reseñas y las páginas de cada ciudad con información real.",
    concepts: ["Relevancia, distancia y prominencia", "Ficha completa y categorías", "Reseñas", "Páginas por ciudad que no sean copias"],
    practice: { title: "Comparar la ficha de una marca con sus tres rivales locales", minutes: 30, steps: ["Buscar el servicio principal en esa ciudad", "Comparar categoría, fotos, reseñas y horarios", "Elegir las dos diferencias más grandes", "Corregir una hoy"] },
    check: "Llamadas y rutas desde la ficha.", sources: [{ title: "Mejorar tu posición local en Google", url: "https://support.google.com/business/answer/7091" }],
  },
  {
    id: "content", area: "seo", title: "Contenido útil con experiencia real", base: 0.35, seen: /\b(contenidos?|articulos?|blogs?|redact\w*|briefs?)\b/, minutes: 35,
    what: "Lo que escribe una IA sin datos ni experiencia propia se parece a todo lo demás. El valor está en lo que solo la marca sabe.",
    concepts: ["Intención de búsqueda", "Experiencia y pruebas", "Autoría y fuentes", "Actualizar antes que publicar más"],
    practice: { title: "Mejorar un artículo con datos que solo tenga la marca", minutes: 45, steps: ["Elegir uno con impresiones y pocos clics", "Añadir un dato, caso o foto propios", "Responder la pregunta en el primer párrafo", "Anotar la fecha para comparar en 28 días"] },
    check: "Clics del artículo 28 días después.", sources: [{ title: "Crear contenido útil, Google (inglés)", url: "https://developers.google.com/search/docs/fundamentals/creating-helpful-content" }],
  },
  {
    id: "estimates", area: "system", title: "Estimar con tus datos y no con optimismo", base: 0, bottlenecks: ["estimate"], minutes: 25,
    what: "Las personas suelen prever menos tiempo del que tardan. Usar lo que tardaste en casos parecidos corrige ese sesgo.",
    concepts: ["Falacia de la planificación", "Casos parecidos como referencia", "Margen antes de la hora meta", "Dividir lo que no sabes estimar"],
    practice: { title: "Poner las horas meta de mañana con tus tiempos reales", minutes: 20, steps: ["Buscar en Pulso cuánto tardaron tres tareas parecidas", "Usar ese tiempo y añadir margen", "Comparar al final del día"] },
    check: "Metas cumplidas a tiempo en dos semanas.", sources: [],
  },
  {
    id: "root-cause", area: "system", title: "Encontrar la causa raíz sin buscar culpables", base: 0, bottlenecks: ["rework", "interruptions", "other"], reworks: ["error", "incomplete", "other"], minutes: 30,
    what: "Arreglar el síntoma hace que el problema vuelva. Una revisión corta encuentra qué lo permitió.",
    concepts: ["Línea de tiempo de lo que pasó", "Preguntar por qué varias veces", "Cambiar el proceso, no exigir más cuidado", "Seguimiento"],
    practice: { title: "Analizar la causa de tu último bloqueo", minutes: 25, steps: ["Escribir qué pasó y cuándo", "Preguntar qué lo permitió hasta llegar a algo que puedas cambiar", "Elegir un solo cambio", "Poner fecha para comprobarlo"] },
    check: "Que el mismo motivo no se repita en un mes.", sources: [{ title: "Cultura de análisis de incidentes, Google SRE (inglés)", url: "https://sre.google/sre-book/postmortem-culture/" }],
  },
  {
    id: "intake", area: "system", title: "Pedir accesos e información antes de empezar", base: 0, bottlenecks: ["info", "waiting", "scope", "tool"], reworks: ["unclear", "changes"], minutes: 20,
    what: "Muchos bloqueos se ven venir: una clave que falta, una cuenta sin respaldo o un pedido a medias.",
    concepts: ["Lista de arranque por tipo de trabajo", "Una persona responsable de cada respuesta", "Plan alterno si no llega", "Guardar accesos de forma segura"],
    practice: { title: "Crear la lista de arranque para un cliente", minutes: 25, steps: ["Anotar qué faltó en tus últimos bloqueos", "Convertirlo en una lista de accesos y datos", "Enviarla al cliente con una fecha", "Usarla en el próximo pedido"] },
    check: "Tareas detenidas por información o accesos.", sources: [],
  },
  {
    id: "automation", area: "system", title: "Conectar agentes a tus herramientas con MCP", base: 0.2, agents: "work", after: "context", minutes: 40,
    what: "Un agente que puede leer y actualizar tus sistemas quita pasos manuales, siempre que tenga permisos limitados.",
    concepts: ["Qué es un servidor MCP", "Herramientas de lectura y de escritura", "Permisos mínimos", "Cuándo basta una plantilla"],
    practice: { title: "Automatizar un paso repetido con un agente y tus herramientas", minutes: 45, steps: ["Elegir un paso que hagas cada semana", "Probarlo primero solo con lectura", "Medir el tiempo que ahorra, incluida la revisión", "Decidir si se queda"] },
    check: "Minutos ahorrados por semana después de revisar.", sources: [{ title: "Introducción a MCP (inglés)", url: "https://modelcontextprotocol.io/docs/getting-started/intro" }],
  },
];
export const catalogSize = catalog.length;

// ---------- Studying ----------

const studyTitle = (title: string) => "Estudiar: " + title;
const practiceTitle = (title: string) => "Aplicar: " + title;
const sameTitle = (task: Task, title: string) => plain(task.title) === plain(title);
/** Study sessions, courses and classes. */
export const isLearning = (task: Task) => habitOf(task) === "learning";

/** A task to study the topic, or to practice it on your own work. */
export function studyTask(topic: StudyTopic, kind: "study" | "practice" = "study"): TaskFields {
  const common = { client: topic.client, goal: null, recurring: false, execution: "personal" as const, plannedStart: null, quality: null };
  const check = topic.check ? "\n\nPara comprobarlo: " + topic.check : "";
  if (kind === "practice" && topic.practice) return {
    ...common, title: practiceTitle(topic.practice.title), category: "focus", effort: topic.practice.minutes, description: ("Para practicar «" + topic.title + "». " + topic.why).slice(0, 850) + check,
    subtasks: topic.practice.steps.map((step) => newSubtask(step)),
  };
  // Whole lines only: a link cut in half is useless.
  const sources = topic.sources.slice(0, 3).map(({ title, url }) => title + ": " + url).reduce((text, line) => text.length + line.length < 480 ? text + "\n" + line : text, "");
  return {
    ...common, title: studyTitle(topic.title), category: "personal", effort: topic.minutes, description: (topic.what + (topic.why ? "\n\n" + topic.why : "")).slice(0, 700) + (sources ? "\n" + sources : ""),
    subtasks: [...topic.concepts.map((concept) => newSubtask(concept)), newSubtask("Escribir con tus palabras qué aprendiste y dónde lo vas a usar")],
  };
}

export type TopicProgress = { minutes: number; study: Task | null; practice: Task | null; practiced: boolean };
/** What you have done about a topic, found by the titles of the tasks Pulso creates. */
export function topicProgress(topic: StudyTopic, tasks: Task[], now: number): TopicProgress {
  const study = tasks.filter((task) => sameTitle(task, studyTitle(topic.title)));
  const practice = topic.practice ? tasks.filter((task) => sameTitle(task, practiceTitle(topic.practice!.title))) : [];
  const open = (list: Task[]) => list.find((task) => task.finishedAt === null) ?? null;
  return {
    minutes: Math.round([...study, ...practice].reduce((sum, task) => sum + elapsed(task, now), 0) / minute),
    study: open(study), practice: open(practice), practiced: practice.some((task) => statusOf(task) === "done"),
  };
}

/** Minutes of study in the days up to now (which can be a past day). A finished task without a timer counts what was planned. */
export function studyMinutes(tasks: Task[], now: number, days = STUDY_DAYS) {
  const start = fromLocalTime(dayKey(now)) - (days - 1) * DAY;
  return Math.round(tasks.filter(isLearning).reduce((sum, task) => {
    const timed = task.sessions.length || task.runningSince !== null;
    return sum + (timed ? elapsed(task, now, start) - elapsed(task, now, now) : task.finishedAt !== null && task.finishedAt >= start && task.finishedAt <= now ? (task.effort ?? 0) * minute : 0);
  }, 0) / minute);
}

// ---------- Suggestions ----------

export type StudySuggestion = {
  topic: StudyTopic; score: number;
  /** What in your work points to it. */
  reasons: string[];
  /** Your tasks behind it, newest first. */
  evidence: Task[];
  /** Another suggested topic that makes this one easier. */
  after: string | null;
};
export type StudyOptions = { context?: string; topics?: StudyTopic[]; limit?: number;
  /** Only what helps with this client, even when another one asks for it more. */
  client?: string;
};

const quoted = (task: Task) => "«" + task.title + "»";
const list = (tasks: Task[]) => [...new Map(tasks.map((task) => [plain(task.title), quoted(task)])).values()].slice(0, 3).join(", ");
const times = (count: number, one: string, many: string) => count + " " + (count === 1 ? one : many);

/** Which kinds of work you do for a client: from your context, or from at least three tasks. */
function tracksOf(client: string, own: Task[], context: string) {
  const name = plain(client);
  const sentences = context.split(/[.\n]\s+|\n/).map(plain).filter((sentence) => sentence.includes(name));
  return (Object.keys(trackWords) as (keyof typeof trackWords)[]).filter((track) =>
    sentences.some((sentence) => trackWords[track].test(sentence)) || own.filter((task) => trackWords[track].test(plainText(task))).length >= (track === "mobile" ? 1 : 3));
}

function topicOf(concept: Concept, client: string | null, reasons: string[], now: number): StudyTopic {
  const { id, area, title, what, concepts, minutes, practice, check, sources } = concept;
  return { id: "topic-" + id, at: now, title, area, client, status: "queue", what, why: reasons.join(" "), concepts, practice, minutes, check, sources, findings: "", learned: "", source: "pulso", updatedAt: now };
}
/** A topic of the catalog by its id, to save it before it was suggested. */
export const catalogTopic = (id: string, now: number) => {
  const concept = catalog.find((item) => "topic-" + item.id === id);
  return concept ? topicOf(concept, null, [], now) : null;
};

/** What to study next, most useful first. Topics you already saved are left out: you decided about those. */
export function studySuggestions(allTasks: Task[], now: number, { context = "", topics = [], limit = 8, client: only }: StudyOptions = {}): StudySuggestion[] {
  const since = now - EVIDENCE_DAYS * DAY;
  const tasks = allTasks.filter((task) => !isExampleTask(task) && !task.quality && !isLearning(task) && !/^aplicar:/.test(plain(task.title)) && (task.finishedAt ?? now) >= since)
    .sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt));
  const period = { start: since, end: now + 1 };
  const links = qualityLinks(allTasks);
  const groups = clientNames(tasks).filter((name) => !only || name.toLocaleLowerCase("es") === only.toLocaleLowerCase("es")).map((client) => {
    const own = tasks.filter((task) => clientOf(task)?.toLocaleLowerCase("es") === client.toLocaleLowerCase("es"));
    return { client: client as string | null, own, tracks: tracksOf(client, own, context) };
  });
  const general = productivity(tasks, now, period);
  const dueTasks = tasks.filter((task) => task.goal !== null && task.goal >= since && task.goal <= now);
  const late = dueTasks.filter((task) => task.finishedAt === null || task.finishedAt > task.goal!);
  const saved = new Set(topics.flatMap(({ id, title }) => [id, plain(title)]));

  const found = catalog.flatMap((concept): (StudySuggestion & { concept: Concept })[] => {
    if (saved.has("topic-" + concept.id) || saved.has(plain(concept.title))) return [];
    const scopes = concept.area === "system" ? (only ? [] : [{ client: null, own: tasks }]) : groups.filter(({ tracks }) => tracks.includes(concept.area as keyof typeof trackWords));
    const best = scopes.map(({ client, own }) => {
      const reasons: string[] = [];
      const evidence: Task[] = [];
      let score = concept.base;
      const where = client ? "En " + client : "En tu trabajo";
      const seen = concept.seen ? own.filter((task) => concept.seen!.test(plainText(task))) : [];
      if (seen.length) {
        score += Math.min(0.9, seen.length * 0.15);
        reasons.push(where + " hiciste " + times(seen.length, "tarea", "tareas") + " de este tipo: " + list(seen) + ".");
        evidence.push(...seen);
      }
      if (concept.agents) {
        const byAgent = own.filter((task) => isAgentTask(task) && task.finishedAt !== null);
        const unchecked = concept.agents === "review" ? byAgent.filter((task) => qualityState(task, links).kind === "unreviewed") : [];
        if (byAgent.length) {
          score += 0.5 * byAgent.length / Math.max(own.length, 4) + Math.min(0.6, unchecked.length * 0.12);
          reasons.push(where + " los agentes terminaron " + times(byAgent.length, "tarea", "tareas") + (unchecked.length ? ", y " + unchecked.length + (unchecked.length === 1 ? " no tiene revisión: " : " no tienen revisión: ") + list(unchecked) : "") + ".");
          evidence.push(...(unchecked.length ? unchecked : byAgent));
        } else if (concept.area === "system") score = 0;
      }
      const blocked = bottleneckStats(own, period).causes.filter(({ cause }) => concept.bottlenecks?.includes(cause));
      const redone = reworkStats(own, period, now).causes.filter(({ cause }) => concept.reworks?.includes(cause));
      for (const { label, tasks: cases } of blocked) {
        score += Math.min(1, cases.length * 0.4);
        reasons.push("Reportaste «" + label.toLocaleLowerCase("es") + "» en " + list(cases) + ".");
        evidence.push(...cases);
      }
      for (const { label, cases } of redone) {
        score += Math.min(1, cases.length * 0.4);
        reasons.push("Rehiciste " + times(cases.length, "entrega", "entregas") + " por este motivo: «" + label.toLocaleLowerCase("es") + "».");
      }
      if (concept.id === "estimates") {
        if (dueTasks.length >= 8 && late.length / dueTasks.length >= 0.4) {
          score += late.length / dueTasks.length;
          reasons.push("No cumpliste a tiempo " + late.length + " de " + dueTasks.length + " horas meta.");
          evidence.push(...late);
        }
        if (general.estimate && general.estimate.tasks >= 5 && general.estimate.ratio >= 1.2) {
          score += 0.4;
          reasons.push("Tus tareas duran " + (Math.round(general.estimate.ratio * 10) / 10).toLocaleString("es-CO") + " veces lo previsto.");
        }
      }
      if (!reasons.length && client) {
        // Nothing in your tasks asks for it yet, so what does goes first.
        score *= 0.6;
        reasons.push("Es una base del trabajo de " + areaLabels[concept.area].toLocaleLowerCase("es") + " que haces para " + client + ".");
      }
      return { client, reasons, evidence: [...new Set(evidence)].slice(0, 5), score };
    }).filter(({ reasons, score }) => reasons.length && score > 0).sort((a, b) => b.score - a.score)[0];
    return best ? [{ concept, topic: topicOf(concept, best.client, best.reasons, now), score: best.score, reasons: best.reasons, evidence: best.evidence, after: null }] : [];
  });
  // Something that builds on another gap waits for it.
  for (const item of found) {
    const before = found.find(({ concept }) => concept.id === item.concept.after);
    if (!before) continue;
    item.after = before.topic.title;
    item.score -= 0.3;
  }
  return found.sort((a, b) => b.score - a.score).slice(0, limit).map(({ concept: _concept, ...item }) => item);
}

/** The topics that help with a strategy: those about the work it names, or the most useful ones. */
export function topicsForStrategy(text: string, suggestions: StudySuggestion[], limit = 3) {
  const words = plain(text);
  const related = suggestions.filter(({ topic }) => topic.area in trackWords && trackWords[topic.area as keyof typeof trackWords].test(words) || (topic.client && words.includes(plain(topic.client))));
  return { related: related.length > 0, items: (related.length ? related : suggestions).slice(0, limit) };
}

// ---------- For ChatGPT and Claude ----------

export function suggestionPayload({ topic, reasons, after }: StudySuggestion) {
  return {
    id: topic.id, tema: topic.title, area: areaLabels[topic.area], cliente: topic.client, queEs: topic.what, porQue: reasons.join(" "), conceptos: topic.concepts, practica: topic.practice && { titulo: topic.practice.title, minutos: topic.practice.minutes, pasos: topic.practice.steps },
    minutosDeEstudio: topic.minutes, comoComprobarlo: topic.check, mejorDespuesDe: after, fuentes: topic.sources,
  };
}
export function topicPayload(topic: StudyTopic, tasks: Task[], now: number) {
  const { minutes, practiced } = topicProgress(topic, tasks, now);
  return {
    id: topic.id, tema: topic.title, area: areaLabels[topic.area], cliente: topic.client, estado: topicStatusLabels[topic.status], queEs: topic.what, porQue: topic.why, conceptos: topic.concepts,
    practica: topic.practice && { titulo: topic.practice.title, minutos: topic.practice.minutes, pasos: topic.practice.steps }, hallazgos: topic.findings || null, aprendido: topic.learned || null, fuentes: topic.sources, minutosDedicados: minutes, practicaHecha: practiced,
  };
}

/** Short, because it goes with every analysis. */
export function knowledgePayload(tasks: Task[], topics: StudyTopic[], suggestions: StudySuggestion[], now: number) {
  const named = (status: TopicStatus) => topics.filter((topic) => topic.status === status).slice(-10).map(({ title, client, learned }) => ({ tema: title, cliente: client, ...(learned ? { aprendido: learned.slice(0, 200) } : {}) }));
  return {
    nota: "Lo que al usuario le conviene aprender, deducido de sus tareas. Son sugerencias, no una medida de lo que sabe.",
    minutosDeEstudioEn14Dias: studyMinutes(tasks, now), estudiando: named("learning"), porEstudiar: named("queue"), yaAplicado: named("applied"), yaDomina: named("known"),
    brechasSugeridas: suggestions.slice(0, 5).map(({ topic, reasons }) => ({ tema: topic.title, cliente: topic.client, porQue: reasons.join(" ").slice(0, 300) })),
  };
}

/** What ChatGPT receives to go beyond the catalog. */
export function learnPayload(tasks: Task[], topics: StudyTopic[], suggestions: StudySuggestion[], question: string, now: number) {
  const since = now - EVIDENCE_DAYS * DAY;
  const recent = tasks.filter((task) => !isExampleTask(task) && (task.finishedAt ?? now) >= since);
  return {
    hoy: dayKey(now), pregunta: question || null,
    clientes: clientNames(recent).slice(0, 10).map((client) => {
      const own = recent.filter((task) => clientOf(task)?.toLocaleLowerCase("es") === client.toLocaleLowerCase("es"));
      return { cliente: client, tareas: own.length, deAgentes: own.filter(isAgentTask).length, ejemplos: [...new Set(own.map(({ title }) => title.slice(0, 80)))].slice(0, 20) };
    }),
    bloqueos: bottleneckStats(recent, { start: since, end: now + 1 }).causes.map(({ label, tasks: cases }) => ({ motivo: label, tareas: cases.slice(0, 4).map(({ title }) => title) })),
    sugerenciasDelMotor: suggestions.map(({ topic, reasons }) => ({ tema: topic.title, cliente: topic.client, porQue: reasons.join(" ") })),
  };
}
