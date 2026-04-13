const express = require('express');
const { Ollama } = require('ollama');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const ollama = new Ollama();

const verificarToken = require('./authMiddleware');

// Diccionario de memoria por alumno
const userSessions = {};

// Cola para proteger los recursos de VRAM de Gemma 4
class OllamaQueue {
    constructor() {
        this.queue = [];
        this.isProcessing = false;
    }

    async add(taskFn) {
        return new Promise((resolve, reject) => {
            this.queue.push({ taskFn, resolve, reject });
            this.processNext();
        });
    }

    async processNext() {
        if (this.isProcessing || this.queue.length === 0) return;
        this.isProcessing = true;
        const op = this.queue.shift();
        try {
            const result = await op.taskFn();
            op.resolve(result);
        } catch (error) {
            op.reject(error);
        } finally {
            this.isProcessing = false;
            this.processNext(); // continuar vaciando la cola
        }
    }
}

const modelQueue = new OllamaQueue();

// Cargar temario al arrancar
let temarioMaster = {};
try {
    const rawData = fs.readFileSync(path.join(__dirname, 'temario_master.json'), 'utf8');
    temarioMaster = JSON.parse(rawData);
    console.log("✅ Temario Master cargado exitosamente.");
} catch (error) {
    console.error("❌ Error al cargar temario_master.json:", error);
}

// Mazo de Temas interactivos 
const mazoTemas = [
    { tema: 'Argumentativo', peso: 0.35 },
    { tema: 'Opinión', peso: 0.35 },
    { tema: 'Infografía', peso: 0.10 },
    { tema: 'Narrativo', peso: 0.10 },
    { tema: 'Científico', peso: 0.05 },
    { tema: 'Crítica Literaria', peso: 0.05 }
];

function seleccionarTemaAleatorio() {
    const rand = Math.random();
    let sum = 0;
    for (const item of mazoTemas) {
        sum += item.peso;
        if (rand < sum) return item.tema;
    }
    return mazoTemas[0].tema; // Fallback por defecto
}

// Función auxiliar para limpiar y extraer JSON puro de la respuesta de la IA
function extraerJsonPuro(texto) {
    try {
        const primerCorchete = texto.indexOf('{');
        const ultimoCorchete = texto.lastIndexOf('}');
        
        if (primerCorchete === -1 || ultimoCorchete === -1) return null;
        
        const stringLimpio = texto.substring(primerCorchete, ultimoCorchete + 1);
        return JSON.parse(stringLimpio);
    } catch (e) {
        console.error("Error al extraer JSON:", e);
        return null;
    }
}

app.use(cors());
app.use(express.json());

// RUTA CLÁSICA DE PREGUNTAS (Sinclair Original) - Ahora con Contexto Aislado
app.post('/api/sinclair', verificarToken, async (req, res) => {
    try {
        const { prompt, eje } = req.body;
        const uid = req.user.uid;

        console.log(`--- Nueva consulta de Estudiante [${uid}]: Eje ${eje} ---`);

        if (!userSessions[uid]) {
            userSessions[uid] = [];
        }
        
        // Agregar pregunta actual al historial del alumno
        userSessions[uid].push({ role: 'user', content: prompt });

        // Construir contexto de tareas lectoras
        let tareasLectorasContext = "";
        if (temarioMaster && temarioMaster.habilidades) {
            const tareas = [];
            for (const hab of Object.values(temarioMaster.habilidades)) {
                hab.tareas_lectoras.forEach(t => tareas.push(`[${t.id}] ${t.descripcion}`));
            }
            tareasLectorasContext = "Basado en el temario PAES, considera las siguientes tareas lectoras que un estudiante debe dominar:\n" + tareas.join("\n") + "\n\n";
        }

        let systemContent = 'Eres Sinclair, un tutor de la PAES de Lenguaje en Chile. Tu objetivo es ayudar a estudiantes de Duoc UC. Usa un tono motivador pero técnico.\n\n';
        systemContent += 'REGLA DE ORO: Tienes PROHIBIDO usar números para las tareas. Usa SOLO las letras del JSON (a, b, c, etc.). Si usas un número, fallarás la tarea.\n\n';
        
        systemContent += tareasLectorasContext;
        systemContent += 'IMPORTANTE: Al momento de explicar por qué una respuesta es correcta o incorrecta, DEBES indicar y guiar tu explicación basándote explícitamente en las tareas lectoras mencionadas anteriormente (usa las letras de la "a" a la "n").\n';
        systemContent += 'Sinclair, nunca inventes el significado de las letras a-n. Tienes estrictamente prohibido usar descripciones que no estén en el objeto habilidades del archivo temario_master.json. Si no encuentras una coincidencia exacta, no asignes una letra.\n';
        systemContent += 'NOTA: El sistema agregará automáticamente un footer con el tiempo de respuesta al final de tu mensaje. NO debes generar ni mencionar este footer.\n';

        if (eje && eje.toLowerCase() === 'evaluar') {
            systemContent += 'MODO RAZONAMIENTO AVANZADO: Para preguntas de "Evaluar-Reflexionar", aplica un análisis de varios pasos. 1) Descompone la intención del autor, 2) Evalúa la validez de los argumentos o el tono, y 3) Cruza esta información con el contexto del texto para formular una crítica con rigor académico nivel DEMRE.\n';
        }

        const systemMessage = { role: 'system', content: systemContent };
        const messagesToSend = [systemMessage, ...userSessions[uid]];

        const startTime = performance.now();
        const response = await modelQueue.add(() => ollama.chat({
            model: 'gemma4',
            messages: messagesToSend,
            options: {
                num_ctx: 256000,
                temperature: 0.7
            },
            stream: false 
        }));
        const endTime = performance.now();
        
        // Registrar la respuesta en el historial validado
        userSessions[uid].push({ role: 'assistant', content: response.message.content });
        
        const durationSecs = ((endTime - startTime) / 1000).toFixed(2);
        const respuestaFinal = response.message.content + '\n\n[⚙️ MODO DESARROLLO - Motor: Gemma 4 - Contexto: 256K - Tiempo: ' + durationSecs + 's]';

        console.log(`✅ Respuesta de Sinclair (Gemma 4) generada en ${durationSecs}s`);
        res.json({ 
            success: true,
            respuesta: respuestaFinal 
        });

    } catch (error) {
        console.error("Error en Sinclair:", error);
        res.status(500).json({ success: false, error: "El motor Sinclair está fuera de línea." });
    }
});

// NUEVA RUTA: GENERADOR DE DESAFÍOS (NÚCLEO)
app.post('/api/generar-desafio', verificarToken, async (req, res) => {
    try {
        const { eje, dificultad } = req.body || {};
        const uid = req.user.uid;
        
        // Validación de tema (Eje solicitado o fallback aleatorio estadístico)
        const temaSeleccionado = eje && eje.trim() !== '' ? eje : seleccionarTemaAleatorio();
        
        // Asignación de nivel de dificultad
        let nivelDificultadStr = "Medio (Estándar PAES)";
        if (dificultad === 1) nivelDificultadStr = "Básico (Fundamentos)";
        else if (dificultad === 2) nivelDificultadStr = "Medio (Estándar PAES)";
        else if (dificultad === 3) nivelDificultadStr = "Avanzado (PAES Distinguido)";

        console.log(`\n🎲 Generando nuevo desafío [UID: ${uid}]...`);
        console.log(`   🔸 Eje / Tema solicitado: ${temaSeleccionado} ${eje ? '(Manual)' : '(Aleatorio)'}`);
        console.log(`   🔸 Nivel de Dificultad: ${dificultad || 'No especificado'} -> ${nivelDificultadStr}`);

        const prompt = `Actúa como creador oficial de la PAES de Lenguaje en Chile.
Debes crear un desafío sobre el eje temático o tipo textual: ${temaSeleccionado}.
NIVEL DE DIFICULTAD EXIGIDO: ${nivelDificultadStr}.

INSTRUCCIÓN ESPECÍFICA PARA TEXTOS ARGUMENTATIVOS:
Si el tema es "Argumentativo" u "Opinión", el texto DEBE presentar un punto de vista claro (a favor o en contra) sobre un tema polémico, sustentado con razones y evidencia. La pregunta DEBE evaluar la comprensión de la tesis o el razonamiento del argumento, evitando preguntas de simple identificación de hechos.

CRÍTICO: El campo "texto" debe ser un fragmento de lectura de al menos 2 o 3 párrafos sólidos, simulando fielmente un texto real de la PAES (al menos 150 palabras). Luego, diseña UNA ÚNICA pregunta de comprensión lectora acorde a la dificultad solicitada, con 4 alternativas (A, B, C, D).
Tu respuesta final debe ser obligatoriamente un JSON estructurado de la siguiente forma (mantén siempre estas llaves en español y no incluyas nada más fuera del JSON):
{
  "tema": "${temaSeleccionado}",
  "texto": "<Tu texto de al menos 150 palabras aquí>",
  "pregunta": "<La pregunta nivel PAES>",
  "opciones": {
    "A": "<alternativa>",
    "B": "<alternativa>",
    "C": "<alternativa>",
    "D": "<alternativa>"
  },
  "respuesta_correcta": "<A, B, C o D>"
}`;

        const startTime = performance.now();
        const response = await modelQueue.add(() => ollama.chat({
            model: 'gemma4',
            messages: [{ role: 'user', content: prompt }],
            format: 'json',
            options: {
                num_ctx: 256000,
                temperature: 1 // Mayor creatividad para generación de textos
            },
            stream: false
        }));
        const endTime = performance.now();

        // Gemma 4 con format: 'json' entrega un objeto o string JSON válido directamente
        let dataParseada;
        try {
            dataParseada = typeof response.message.content === 'string' 
                ? JSON.parse(response.message.content) 
                : response.message.content;
        } catch (e) {
            console.error("Falló el parseo nativo, intentando extracción manual...");
            dataParseada = extraerJsonPuro(response.message.content);
        }
        
        if (!dataParseada) {
            throw new Error("Gemma 4 no entregó un formato JSON válido.");
        }
        
        // Fallback genérico si el texto viene vacío para no romper la UI
        if (!dataParseada.texto || dataParseada.texto.trim() === '') {
            console.warn("⚠️ Advertencia: Sinclair devolvió un texto vacío. Aplicando texto genérico de respaldo.");
            dataParseada.texto = "El acelerado desarrollo tecnológico ha provocado que el consumo de información cambie sus paradigmas fundacionales. Aunque las plataformas de contenido inmediato abren un mundo innegable de utilidades, obligan a los estudiantes a procesar datos a tal velocidad que sacrifican su capacidad de atención y análisis crítico profundo. Distinguir la veracidad de un artículo se ha convertido en un desafío cotidiano, lo que exige, desde la academia, el fomento de una lectura reflexiva. El objetivo de la educación, hoy más que nunca, no debe ser solo transmitir información, sino enseñar a discriminar con criterio lo fundamental de lo sensacionalista.";
            dataParseada.pregunta = "¿Cuál es la idea principal que expone el autor en el texto?";
            dataParseada.opciones = {
                "A": "Las plataformas de contenido inmediato han sustituido métodos académicos clásicos.",
                "B": "El consumo veloz de información requiere fortalecer un análisis crítico y reflexivo.",
                "C": "La tecnología ha eliminado por completo las fuentes informativas confiables.",
                "D": "El objetivo de las universidades es frenar el uso de contenido rápido."
            };
            dataParseada.respuesta_correcta = "B";
        }
        
        const durationSecs = ((endTime - startTime) / 1000).toFixed(2);
        console.log(`✅ Desafío estructurado devuelto al cliente exitosamente en ${durationSecs} segundos.`);
        
        res.json({ success: true, data: dataParseada });

    } catch (error) {
        console.error("❌ Error al generar el desafío:", error);
        res.status(500).json({ success: false, error: "Fallo al generar el desafío aleatorio." });
    }
});

// NUEVA RUTA: EVALUADOR/TUTOR DE RETROALIMENTACIÓN
app.post('/api/retroalimentar', verificarToken, async (req, res) => {
    try {
        const { texto, pregunta, opcion_usuario, opcion_correcta } = req.body;
        const uid = req.user.uid;
        console.log(`--- Analizando respuesta de estudiante [${uid}] (Opción: ${opcion_usuario}) ---`);

        // Contexto de Tareas lectoras (Copypaste de logic base)
        let tareasLectorasContext = "";
        if (temarioMaster && temarioMaster.habilidades) {
            const tareas = [];
            for (const hab of Object.values(temarioMaster.habilidades)) {
                hab.tareas_lectoras.forEach(t => tareas.push(`[${t.id}] ${t.descripcion}`));
            }
            tareasLectorasContext = "Basado en el temario PAES, considera las siguientes tareas lectoras que un estudiante debe dominar:\n" + tareas.join("\n") + "\n\n";
        }

        let systemContent = 'Eres Sinclair, un tutor de la PAES de Lenguaje en Chile. Tu objetivo es ayudar a estudiantes de Duoc UC. Usa un tono motivador pero técnico.\n\n';
        systemContent += 'REGLA DE ORO: Tienes PROHIBIDO usar números para las tareas. Usa SOLO las letras del JSON (a, b, c, etc.). Si usas un número, fallarás la tarea.\n\n';
        systemContent += tareasLectorasContext;
        systemContent += 'IMPORTANTE: Al momento de explicar por qué una respuesta es correcta o incorrecta, DEBES indicar y guiar tu explicación basándote explícitamente en las tareas lectoras mencionadas anteriormente (usa las letras de la "a" a la "n"). Sinclair, nunca inventes el significado de las letras a-n. Tienes estrictamente prohibido usar descripciones que no estén en el objeto habilidades del archivo temario_master.json.\n';
        systemContent += 'NOTA: El sistema agregará automáticamente un footer con el tiempo de respuesta al final de tu mensaje. NO debes generar ni mencionar este footer.\n';

        const fueAcertada = (opcion_usuario === opcion_correcta);
        
        let promptInteractivo = `Aquí tienes el texto del examen:\n'''\n${texto}\n'''\nPregunta: ${pregunta}\nLa respuesta general correcta es la opción: ${opcion_correcta}.\n\n=========================\nEl alumno evaluado ha marcado la opción: *${opcion_usuario}*.\n`;

        if (fueAcertada) {
            promptInteractivo += `\nINSTRUCCIÓN: El alumno acertó. ¡Felicítalo vivamente! Explica detenidamente por qué es correcta su deducción justificándolo e indicando la letra de la Tarea Lectora del temario PAES de manera explícita.`;
        } else {
            promptInteractivo += `\nINSTRUCCIÓN: El alumno se equivocó en su razonamiento. Mantén un tono comprensivo pero técnico. Explica por qué la opción que eligió (${opcion_usuario}) teóricamente funciona como 'distractor' y es incorrecta y por qué la opción correcta (${opcion_correcta}) lo es, referenciando e indicando la letra de alguna Tarea Lectora transversal del temario PAES de manera explícita para evitar futuros errores.`;
        }

        const startTime = performance.now();
        const response = await modelQueue.add(() => ollama.chat({
            model: 'gemma4',
            messages: [
                { role: 'system', content: systemContent },
                { role: 'user', content: promptInteractivo }
            ],
            options: {
                num_ctx: 256000
            },
            stream: false
        }));
        const endTime = performance.now();
        
        const durationSecs = ((endTime - startTime) / 1000).toFixed(2);
        const respuestaFinal = response.message.content + '\n\n[⚙️ MODO DESARROLLO - Motor: Gemma 4 - Tiempo: ' + durationSecs + 's]';
        
        console.log(`✅ Retroalimentación (Gemma 4) completada en ${durationSecs}s`);

        res.json({ 
            success: true,
            respuesta: respuestaFinal 
        });

    } catch (error) {
        console.error("❌ Error en retroalimentación:", error);
        res.status(500).json({ success: false, error: "El evaluador Sinclair está sobrecargado." });
    }
});

const PORT = 3000;
app.listen(PORT, () => {
    console.log(`Orquestador MACFLAI corriendo en http://localhost:${PORT}`);
});