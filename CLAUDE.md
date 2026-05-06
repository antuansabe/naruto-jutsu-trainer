# Naruto Jutsu Trainer — CLAUDE.md

## Project Overview
Web app que usa computer vision (MediaPipe Hands) para detectar hand signs de Naruto en tiempo real.
Al completar una secuencia correcta, se dispara un efecto visual (Chidori, Rasengan, etc.).

## Stack
- **Frontend:** Vanilla HTML/CSS/JS (sin framework — keep it simple)
- **CV:** MediaPipe Hands via CDN (browser-native, no backend)
- **Effects:** Canvas API (partículas, glow, lightning)
- **Build:** Ninguno en v1 — archivo único index.html

## Project Structure
```
naruto-jutsu-trainer/
├── CLAUDE.md          ← este archivo
├── index.html         ← app completa (single file v1)
├── signs/             ← imágenes de referencia de cada hand sign
│   ├── tiger.png
│   ├── hare.png
│   └── ...
└── README.md
```

## Hand Signs Implementados (v1 — rule-based)
| Sign   | Landmarks clave                        |
|--------|----------------------------------------|
| Tiger  | Todos los dedos doblados, pulgares up  |
| Hare   | Index + middle extendidos, resto down  |
| Monkey | Puño cerrado completo                  |
| Ram    | Index + pinky extendidos (cuernos)     |

## Jutsus Disponibles (v1)
| Jutsu    | Secuencia             | Efecto              |
|----------|-----------------------|---------------------|
| Chidori  | Tiger → Hare → Monkey | Lightning azul      |
| Rasengan | Ram → Tiger → Tiger   | Espiral de energía  |

## Reglas de Desarrollo
- **NO** introducir frameworks hasta que v1 esté funcional
- Cada función tiene una sola responsabilidad
- Los clasificadores de gestos van en un módulo separado (`gestureClassifier`)
- Los efectos van en un módulo separado (`effectsEngine`)
- Commitear después de cada feature funcional
- Si algo tarda más de 30 min, simplificarlo

## Comandos Frecuentes
```bash
# Servir localmente
python3 -m http.server 8080

# Abrir en browser
open http://localhost:8080
```

## Known Limitations (v1)
- Clasificación rule-based: funciona bien para 4 signos simples
- Sin soporte multi-mano en v1
- Requiere buena iluminación

## Out of Scope (v1)
- Backend / persistencia
- Login / usuarios
- Más de 2 jutsus
- Modelo ML custom (post-v1)
