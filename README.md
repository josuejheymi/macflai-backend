# 🌌 MACFLAI Backend

Microservicio orquestador construido en **Node.js** con Express, diseñado para gestionar la compleja lógica de inferencia del tutor de IA "Sinclair". El sistema actúa como puente de ultra-alta eficiencia entre la aplicación cliente (Android) y los modelos de lenguaje desplegados localmente o en infraestructura propia.

## ✨ Características Principales

* **Aislamiento Semántico por Alumno**: Implementa un registro de memoria segmentado por `uid` garantizando que las consultas, conversaciones y los historiales de los estudiantes se mantengan exclusivos dentro del gran contexto del LLM.
* **Gatekeeper con Firebase Admin**: Protege las rutas principales con estricta autorización de nivel de servidor a través de tokens JWT (Bearer Tokens) validados contra las políticas estrictas de Google Firebase IAM.
* **Serialización de VRAM (OllamaQueue)**: Algoritmo de manejo de colas de múltiples promesas (Mutex) para garantizar escalar la demanda en un cuello de botella estructurado 1 a 1, protegiendo al modelo local (Gemma 4 - 9.6GB) del colapso por ráfagas concurrentes.
* **Context Window Activa**: Orientado para inferencias que demanden capacidades extendidas (256K tokens), ideal para textos académicos masivos de la PAES chilena.

## 🚀 Arquitectura de Rutas API

Todos los endpoints (salvo excepciones declaradas) operan bajo demanda estricta del middleware `authMiddleware.js` y requieren la cabecera `Authorization: Bearer <token_firebase>`.

| Ruta POST | Descripción |
| --- | --- |
| `/api/sinclair` | Canal conversacional principal del tutor. Resuelve la duda interactiva de un alumno reteniendo su estado persistente temporal en memoria. |
| `/api/generar-desafio` | Motor asíncrono capaz de redactar material inédito estructurado (format: `json`) alineado a la malla DEMRE / PAES. Nivel de dificultad parametrizable. |
| `/api/retroalimentar` | Procesa un JSON con las respuestas correctas frente a las elecciones del usuario para orquestar la justificación técnica de por qué un alumno ha triunfado o se ha equivocado. |

## 🛠️ Tecnologías

- **Entorno**: Node.js v18+
- **Framework Obrero**: Express.js
- **Motor LLM Base**: Ollama (Cargando iteraciones como `gemma4`)
- **Seguridad**: `firebase-admin` integrado para encriptar validaciones inter-cliente.

## 📦 Instalación y Despliegue Local

1. Clonar el repositorio.
2. Posicionar el archivo de encriptación maestro `serviceAccountKey.json` en la raíz (Este archivo se oculta de Git por seguridad vía `.gitignore`).
3. Instalar las dependencias con `npm install` (CORS, Express, Firebase Admin, Ollama SDK).
4. Ejecutar localmente con `node server.js` (O exponer a producción con PM2).

> **Aviso de Infraestructura**: Si levantas un LLM pesado localmente, ten a consideración de que `OllamaQueue` ya limitará los hilos y generará retrasos en las peticiones según la complejidad del texto entregado, pero el servidor principal (Express event-loop) nunca será bloqueado.
