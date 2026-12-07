# Impostor en la casa

Among Us en la vida real, para jugar con los celulares en la casa de verano.
Un solo servidor Node, **sin base de datos**: la partida vive en memoria y se guarda sola en `partida.json` por si se reinicia.

## Opción A: una compu en la casa (lo más simple)

1. Instalá Node.js (18 o más nuevo) en una compu que quede prendida y conectada al WiFi.
2. Descomprimí esta carpeta, abrí una terminal adentro y corré:

   ```
   node server.js
   ```

3. La terminal muestra algo como `En los celus (mismo WiFi): http://192.168.0.23:3000`.
   Todos entran a esa dirección desde el celu, conectados al mismo WiFi.
4. El primero que entra es el host. Desde Configuración → "Carteles para imprimir" tenés los carteles de cada lugar (con QR para entrar).

Tips: la compu no tiene que suspenderse. Si Windows pregunta por el firewall, permitile el acceso a Node en redes privadas.

Sin HTTPS los celus no reciben notificaciones push en segundo plano, así que **todos tienen que tener la app abierta en pantalla**.
La app evita que la pantalla se apague (con un video mudo invisible) y las alertas suenan y vibran.

## Opción B: en internet, con HTTPS (Render, gratis)

Sirve si querés notificaciones push con la app en segundo plano, o si el WiFi no llega a toda la casa (usan datos).

1. Subí esta carpeta a un repo de GitHub.
2. En render.com: New → Blueprint → elegí el repo (usa `render.yaml`). O New → Web Service con build `npm install` y start `node server.js`.
3. Pasá la URL `https://...onrender.com` a todos.
4. Cada uno toca "Activar notificaciones" en la sala. En iPhone, primero "Compartir → Agregar a inicio" y abrir la app desde ese ícono (iOS 16.4+).

Ojo: el plan gratis de Render se duerme si nadie lo usa por 15 minutos (tarda ~1 minuto en despertar) y al dormirse se borra la partida y el historial.

## Cómo se juega

- **Sortear ronda** (host): 2 impostores y 7 tripulantes, en secreto. Cada uno mantiene apretada la tarjeta para ver su rol. Los impostores ven a su compañero.
- **Tareas**: 3 comunes (pueden repetirse) + 2 específicas (únicas). La app reparte los lugares para que la gente se esparza por la casa. La barra global llega a 100% → ganan los tripulantes. Los impostores tienen tareas falsas que no suman.
- **Muertes**: el impostor toca el hombro y marca "Maté" (45 s de espera entre muertes). La víctima toca "Me mataron" y se tira al piso. Cuando alguien lo encuentra, toca "Reportar cuerpo".
- **Reuniones**: por cuerpo reportado o botón de emergencia (solo desde la Cocina, una vez por jugador por ronda). Alerta con sirena y vibración en todos los celus, 3 min de discusión y votación secreta. Empate o "Saltar" = nadie se va.
- **Sabotajes** (impostores): Quincho, Altillo o Cocina. Hay 1 minuto para que 2 jugadores mantengan apretado el botón amarillo en ese lugar durante 10 s. Si no, ganan los impostores. 3 min de espera entre sabotajes.
- **Ganan los impostores** si igualan en cantidad a los tripulantes vivos o si un sabotaje no se desactiva.
- Los muertos, una vez encontrados, siguen haciendo tareas como fantasmas (se puede apagar).

Todo es configurable desde la pantalla de Configuración del host: banco de tareas, lugares, cantidad de impostores, tiempos y si se revela el rol del expulsado.

## Si algo falla

- **Se cerró la app o se apagó el celu**: volvé a entrar a la dirección; si no te reconoce, entrá con el mismo nombre y recuperás tu rol y tus tareas.
- **El host se fue**: cualquiera puede tocar "Ser host" en la sala si el host está desconectado.
- **Empezar de cero**: frená el servidor y borrá `partida.json`.

La lógica sensible (roles, quién es impostor, votos) se resuelve en el servidor: cada celu recibe solo lo que le corresponde ver.
