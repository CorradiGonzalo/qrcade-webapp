/*
  ============================================================================
  NexoQR — Firmware "display" v1.1.0 (pantalla externa táctil para garra)
  Placa: Guition JC3248W535 — ESP32-S3, pantalla IPS 3.5" 320x480,
  controlador AXS15231B por bus QSPI (MISMA placa que ya usamos para la
  pantalla externa de cafetera, ver qrcade_cafetera_display_v2.5.1).
  ============================================================================
  NOVEDAD v1.1.0 (logo de Nexo, subido desde /admin/firmware — pedido
  explícito del dueño, dic/2026):
  La v1.0.0 decía explícitamente "no usa microSD/slideshow de logos" — eso
  cambia acá. Se porta el MISMO mecanismo que ya usa cafetera desde v2.5.0
  (ver qrcade_cafetera_display_v2.5.1), pero sólo para el logo NexoQR
  global (logo_nexo_url/version en api/display/[code]/qr) — garra no tiene
  "logo del cliente" por máquina, así que NO se portó esa mitad (LOGO1.BIN/
  RUTA_LOGO_CLIENTE no existen acá, sólo LOGO2.BIN/RUTA_LOGO_NEXO).
  Mismos pines de SD que cafetera (CS=10 SCK=12 MOSI=11 MISO=13, mismo
  periférico HSPI para no competir con el QSPI de la pantalla — ver v2.1.1
  de cafetera). Dos usos, pedidos los dos por el dueño:
    1. Splash a pantalla completa al bootear (mostrarLogoPantallaCompleta),
       antes de conectar WiFi — igual que cafetera.
    2. (Reemplazado en v1.2.0, ver abajo) Badge chico en la esquina del
       menú — el primer intento (nearest-neighbor) quedaba ilegible a
       ~44px, y el segundo (area-average + fondo transparentado) seguía
       viéndose mal: el logo es arte de líneas finas (estilo QR) y a ese
       tamaño cualquier técnica de achicado se ve como ruido, no es un bug
       de la técnica sino un límite del propio logo a tamaño chico.
  Si la SD no está, no hay logo subido todavía, o falla la lectura: tanto
  el splash como lo de abajo caen solos a su versión vectorial de siempre
  — nunca bloquea ni rompe nada de lo que ya andaba (menú, QR, touch,
  watchdog, pago acreditado).

  NOVEDAD v1.2.0 (pantalla de MENÚ rediseñada — mockup aprobado por el
  dueño, dic/2026; el resto de las pantallas —boot/offline/pausa/QR de un
  botón/pago acreditado— NO se tocó):
  En vez del badge chico de v1.1.0, la pantalla de menú (dibujarPantallaMenu,
  la "de reposo" con los 3 botones de fichas) ahora:
    - Tiene fondo BLANCO (antes era COLOR_SIDEBAR, el oscuro de siempre) con
      el logo real de Nexo de fondo, a tamaño completo de pantalla y muy
      tenue (dibujarLogoFondoClaro: mezcla cada píxel del .BIN hacia blanco
      al 45%, no lo deja opaco) — a ese tamaño el logo SÍ se lee bien,
      a diferencia del badge chico. Si no hay SD/logo, la pantalla queda
      blanca lisa (sin watermark), nunca rompe nada.
    - El título "NexoQR" se dibuja más grande (textSize 3) y en dos colores
      de marca ("Nexo" en azul COLOR_BRAND, "QR" en violeta COLOR_BRAND_2
      — dibujarTituloNexoQR) en vez de un degradado píxel a píxel real: ese
      degradado necesitaría leer/escribir directo el framebuffer del canvas
      con una API que no podemos confirmar sin compilador local (acá no hay
      arduino-cli para probarlo), así que se eligió el camino seguro — el
      propio isotipo real también usa dos colores distintos para "Nexo" y
      "QR", así que el efecto visual es consistente con la marca.
    - El subtítulo "Elegí cuántas fichas querés" también más grande
      (textSize 2, antes 1) y en "negrita falsa" (centrarTextoNegrita: la
      fuente de GFX no tiene variante bold, se redibuja 1px corrido para
      engrosar el trazo, truco clásico en displays embebidos).
  Los botones de fichas, el QR de cada botón, el aviso de pago acreditado y
  TODA la lógica de cobro/generación de QR NO se tocaron — mismas
  funciones, mismas coordenadas de hit-test del touch.
  ============================================================================
  QUÉ ES ESTO (pedido explícito del dueño, dic/2026):
  Hasta ahora una garra (peluchera) mostraba todo en la pantalla de SU
  PROPIA placa (qrcade_v2.ino — la que tiene el relé/motor y cobra). A
  partir de esta pieza nueva, esa pantalla propia queda en negro (ver el
  cambio mínimo en qrcade_v2.ino) y TODO lo visual pasa a esta segunda
  ESP32, sólo pantalla, clon de la que ya usamos en cafetera:

    - NO tiene relé ni ningún pin de salida de potencia.
    - NO habla con Mercado Pago directamente.
    - NO hace /api/device/checkin, no tiene factory_key, no se "reclama"
      desde el panel como una máquina nueva.
    - Lo ÚNICO que hace es pedir, cada pocos segundos, el estado vigente
      de la garra a la que está asociada (vía GET /api/display/{codigo}/qr)
      y dibujar un MENÚ TÁCTIL con hasta 3 "botones de fichas" (ver
      migración 0022 y DeviceFichaBotonesForm en el panel) — cada uno con
      su propio precio. Tocás un botón y aparece el QR de ESE precio.

  A diferencia de cafetera, esta pantalla NO tiene QR de empleado (no
  aplica acá). Desde v1.1.0 SÍ usa microSD para el logo de Nexo (ver
  arriba) — si no hay SD o todavía no se subió ningún logo, sigue cayendo
  al isotipo vectorial de siempre (dibujarLogoNexoQR), así que una unidad
  sin SD sigue funcionando exactamente igual que en v1.0.0. Todo lo demás
  (WiFiManager, código de
  emparejamiento, touch I2C, motor de dibujo de QR, watchdog, aviso
  automático de "pago acreditado") es EXACTAMENTE el mismo mecanismo
  comprobado que ya usa la pantalla de cafetera — sólo se adaptó la
  pantalla de "menú + detalle de un botón" en vez de "QR fijo + QR de
  empleado con PIN".

  El "código de emparejamiento" (8 caracteres, generado desde el panel en
  la página de la máquina — ver DisplayPairingCard.tsx / migración 0014,
  ahora también disponible para garra) es lo único que vincula esta
  pantalla con la garra correspondiente.

  Paleta: la misma del panel web / mockup aprobado (fondo oscuro
  #05070c/#0a0e18/#0b1220, degradé de marca #1447e6→#7b2fe0 tomado del
  logo real) — a propósito DISTINTA de la paleta clara que usa la
  pantalla de cafetera (ahí no se tocó nada, sigue igual).

  ----------------------------------------------------------------------------
  Pines pantalla (QSPI, igual que la de cafetera):
    CS=45  SCK=47  D0=21  D1=48  D2=40  D3=39   Backlight=1 (activo HIGH)

  Touch (I2C propio, igual que la de cafetera):
    SDA=4  SCL=8  AXS15231B en 0x3B. Si en hardware real el touch no
    responde o registra en el lugar equivocado, ajustar TOUCH_SDA/
    TOUCH_SCL o los flags TOUCH_SWAP_XY/TOUCH_INVERT_X/TOUCH_INVERT_Y
    más abajo — nunca hace falta tocar nada de la lógica de cobro.

  Librerías necesarias (Arduino Library Manager) — mismas que cafetera:
    - WiFiManager (tzapu)
    - ArduinoJson
    - GFX Library for Arduino (moononournation / Arduino_GFX_Library) 1.5.0+
    - QRCode (ricmoo) — se usa la copia local qrcode_impl.c/h (copiar el
      mismo archivo que usa qrcade_cafetera_display_v2.5.1).

  Configuración en Arduino IDE (Tools): Board "ESP32S3 Dev Module", USB
  CDC On Boot "Enabled", PSRAM "OPI PSRAM", Flash Size 16MB, cualquier
  Partition Scheme de 16MB.
  ============================================================================
*/

#include <WiFi.h>
#include <WiFiManager.h>
#include <Preferences.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include <SPI.h>
#include <SD.h>
#include <HTTPClient.h> // sólo para descargarLogoASD() — el resto de las llamadas al backend sigue usando el socket TLS crudo de consultarQR(), sin tocarlo
#include <Wire.h>
#include <Arduino_GFX_Library.h>
#include <esp_task_wdt.h>
#include "qrcode_impl.h"

// ============================================================================
//                          CONFIG DE BACKEND
// ============================================================================
static const char *BACKEND_HOST = "qrcade.dev";
static const uint16_t BACKEND_PORT = 443;
// Se completa en tiempo de ejecución con "/api/display/" + codigo + "/qr".

static const char *FIRMWARE_VERSION = "garra_display-1.2.2";

// ============================================================================
//                CONFIG DE HARDWARE — pantalla QSPI (JC3248W535)
// ============================================================================
#define LCD_CS   45
#define LCD_SCK  47
#define LCD_D0   21
#define LCD_D1   48
#define LCD_D2   40
#define LCD_D3   39
#define LCD_BL   1

#define SCREEN_WIDTH  320
#define SCREEN_HEIGHT 480

static const int CONFIG_BUTTON_PIN = 0;
static const unsigned long CONFIG_BUTTON_HOLD_MS = 2000;

// ============================================================================
//     CONFIG DE HARDWARE — microSD (logo de Nexo), NUEVO v1.1.0
// ============================================================================
// Mismos pines/periférico que cafetera (ver v2.1.1 de esa placa): HSPI,
// aparte del QSPI que usa la pantalla, para que no compitan por el mismo
// bus (eso corrompía los colores de la pantalla al leer la SD).
#define SD_CS   10
#define SD_SCK  12
#define SD_MOSI 11
#define SD_MISO 13
SPIClass sdSPI(HSPI);

Arduino_DataBus *bus = new Arduino_ESP32QSPI(LCD_CS, LCD_SCK, LCD_D0, LCD_D1, LCD_D2, LCD_D3);
Arduino_GFX *panel = new Arduino_AXS15231B(bus, GFX_NOT_DEFINED /* reset */, 0 /* rotation */, false /* ips */, SCREEN_WIDTH, SCREEN_HEIGHT);
Arduino_Canvas *gfx = new Arduino_Canvas(SCREEN_WIDTH, SCREEN_HEIGHT, panel, 0, 0, 0);

// ============================================================================
//         TOUCH (AXS15231B) — bus I2C propio, para el menú de botones
// ============================================================================
// Mismo chip/protocolo que la pantalla de cafetera (SDA=GPIO4, SCL=GPIO8,
// dirección 0x3B, confirmado contra el componente "axs15231" de ESPHome).
#define TOUCH_SDA  4
#define TOUCH_SCL  8
#define TOUCH_I2C_ADDR 0x3B

// Si al tocar la pantalla el menú registra el toque en un lugar distinto
// de donde se tocó, ajustar estos 3 flags durante el bring-up — nunca
// hace falta tocar nada más del firmware ni de la lógica de cobro.
static const bool TOUCH_SWAP_XY   = false;
static const bool TOUCH_INVERT_X  = false;
static const bool TOUCH_INVERT_Y  = false;

// Comando de lectura del controlador táctil AXS15231B — protocolo
// confirmado contra axs15231_touchscreen.cpp (ESPHome): se escriben estos
// 11 bytes (los últimos quedan en 0) y se leen 8 bytes de respuesta.
static const uint8_t AXS_READ_TOUCHPAD[11] = {
  0xb5, 0xab, 0xa5, 0x5a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00
};

/** Lee el touch. Devuelve false si no hay ningún dedo apoyado (o si el
 * I2C falló) — nunca bloquea más que una transacción I2C normal. */
bool leerToque(int &xOut, int &yOut) {
  Wire.beginTransmission(TOUCH_I2C_ADDR);
  Wire.write(AXS_READ_TOUCHPAD, sizeof(AXS_READ_TOUCHPAD));
  if (Wire.endTransmission(true) != 0) return false;

  int leidos = Wire.requestFrom((int)TOUCH_I2C_ADDR, 8);
  if (leidos != 8) return false;

  uint8_t datos[8];
  for (int i = 0; i < 8; i++) datos[i] = Wire.read();

  if (datos[0] != 0 || datos[1] == 0) return false; // sin toque

  int x = ((datos[2] & 0x0F) << 8) | datos[3];
  int y = ((datos[4] & 0x0F) << 8) | datos[5];

  if (TOUCH_SWAP_XY) { int tmp = x; x = y; y = tmp; }
  if (TOUCH_INVERT_X) x = SCREEN_WIDTH - 1 - x;
  if (TOUCH_INVERT_Y) y = SCREEN_HEIGHT - 1 - y;

  xOut = x;
  yOut = y;
  return true;
}

// ============================================================================
//     PALETA DE MARCA (NexoQR) — RGB565, tomada del panel web / mockup
// ============================================================================
// A propósito es la paleta OSCURA del panel (#05070c/#0a0e18/#0b1220 +
// degradé #1447e6->#7b2fe0), distinta de la paleta clara que usa la
// pantalla de cafetera (esa no se tocó).
#define COLOR_NEGRO      0x0000
#define COLOR_BLANCO     0xFFFF
#define COLOR_ROJO       0xF800
#define COLOR_GRIS       0x7BEF
#define COLOR_AMARILLO   0xFFE0
#define COLOR_BG         0x0021 // #05070c
#define COLOR_SIDEBAR    0x0863 // #0a0e18 — fondo de las pantallas
#define COLOR_SURFACE    0x0884 // #0b1220 — footers/paneles
#define COLOR_LINE_SOFT  0x1928 // #1c2740 — líneas separadoras
#define COLOR_BRAND      0x123C // #1447e6 — degradé, arriba
#define COLOR_BRAND_2    0x797C // #7b2fe0 — degradé, abajo
#define COLOR_INK        0xEF9F // #eaf0ff — texto principal
#define COLOR_INK_MUTED  0x8CB7 // #8a97b8 — texto secundario
#define COLOR_INK_FAINT  0x5B51 // #5b6889 — texto terciario/captions
#define COLOR_OK         0x4EF0 // #4ade80
#define COLOR_OK_BG      0x0943 // #0e2b18

// NUEVO v1.2.0 — sólo para la pantalla de MENÚ, que desde el mockup
// aprobado tiene fondo BLANCO (el resto de las pantallas sigue con la
// paleta oscura de arriba, no se tocó nada de eso).
#define COLOR_INK_MUTED_CLARO 0x424B // texto secundario sobre fondo blanco (~ rgb 65,72,95)

// NUEVO v1.2.1 — colores por botón (amarillo/verde/rojo, en ese orden fijo
// de arriba a abajo), pedido explícito del dueño: antes los 3 botones
// usaban el mismo degradé azul-violeta de marca, ahora cada fila tiene su
// propio color. Sólo cambia esto — el resto del menú (fondo, logo, título,
// QR de cada botón) queda exactamente igual.
#define COLOR_BOTON_AMARILLO_1 0xCC40 // ~ rgb 202,138,4  (mas oscuro, arriba del degrade)
#define COLOR_BOTON_AMARILLO_2 0xFE62 // ~ rgb 250,204,21 (mas claro, abajo del degrade)
#define COLOR_BOTON_VERDE_1    0x1407 // ~ rgb 21,128,61
#define COLOR_BOTON_VERDE_2    0x4EF0 // ~ rgb 74,222,128 (= COLOR_OK)
#define COLOR_BOTON_ROJO_1     0xB8E3 // ~ rgb 185,28,28
#define COLOR_BOTON_ROJO_2     0xFB8E // ~ rgb 248,113,113

// ============================================================================
//                          BLINDAJE / HARDENING
// ============================================================================
static const bool DEBUG_LOG = true;
static const uint32_t WDT_TIMEOUT_S = 30;
static const uint32_t WDT_TIMEOUT_PORTAL_S = 90;
static const unsigned long WIFI_DOWN_RESTART_MS = 5UL * 60UL * 1000UL; // 5 min
static const unsigned long RESTART_INTERVAL_MS = 12UL * 60UL * 60UL * 1000UL; // 12 h
static const uint32_t HEAP_SAFETY_THRESHOLD = 20000; // bytes
static const unsigned long POLL_INTERVAL_MS = 15000;

unsigned long lastPollAt = 0;
unsigned long lastWifiOkAt = 0;
unsigned long bootAt = 0;

uint32_t pollOkCount = 0;
uint32_t pollFailCount = 0;

// ============================================================================
//                          ESTADO DE LA MÁQUINA
// ============================================================================
String pollStatus = "";
bool devicePaused = false;
// Ver migración 0017 — existe en la tabla para cualquier kind, pero en
// la práctica para garra siempre llega false (nunca se setea desde el
// firmware de cobro de garra). Se deja el campo por las dudas/futuro:
// si alguna vez garra reporta un estado de "limpieza"/mantenimiento
// equivalente, esta pantalla ya sabe reaccionar sin más cambios.
bool cachedIsCleaning = false;

// "Botones de fichas" — ver migración 0022. Hasta 3, cada uno con su
// propio QR de monto fijo. Índice 0..2 = slot 1..3.
struct BotonFicha {
  String nombre = "";
  int fichas = 0;
  double monto = 0;
  String qrData = "";
};
BotonFicha cachedBotones[3];

// ============================================================================
//                          ESTADO DE PANTALLA
// ============================================================================
enum DisplayState {
  SHOW_BOOT,
  SHOW_MENU,
  SHOW_OFFLINE,
  SHOW_PAUSADA,
  SHOW_LIMPIANDO,
  SHOW_SIN_CODIGO,
  SHOW_CODIGO_INVALIDO,
  SHOW_CONFIG_PORTAL
};
DisplayState currentState = SHOW_BOOT;
DisplayState previousState = SHOW_BOOT;

// ============================================================================
//           OVERLAY "DETALLE DE BOTÓN" (QR de un precio puntual)
// ============================================================================
// Capa INDEPENDIENTE del estado normal de arriba: sólo puede activarse
// mientras currentState == SHOW_MENU, y se corta sola de inmediato si
// currentState deja de ser SHOW_MENU por cualquier motivo (ver
// actualizarPantalla) — el estado real de la máquina siempre tiene
// prioridad sobre este overlay. A diferencia del "QR de empleado" de
// cafetera, acá NO hay PIN: los 3 botones son públicos.
enum OverlayMode { OVERLAY_NONE, OVERLAY_BOTON_QR, OVERLAY_PAGO_ACREDITADO };
OverlayMode overlayActual = OVERLAY_NONE;
OverlayMode overlayAnterior = OVERLAY_NONE;

int slotActivo = 0; // 1..3 mientras OVERLAY_BOTON_QR está activo
unsigned long overlayBotonDesde = 0;
static const unsigned long DUR_BOTON_QR_MS = 45000; // vuelve sola al menú si nadie la cierra
static const unsigned long DEBOUNCE_TOQUE_MS = 250;

bool touchTocadoAntes = false;
unsigned long ultimoToqueRegistradoAt = 0;

// ============================================================================
//                 OVERLAY "PAGO ACREDITADO" (aviso automático)
// ============================================================================
// Igual que cafetera: no lo dispara un toque sino hacerPoll(), cada vez
// que devices.last_payment_at cambia respecto del último valor visto.
// No distingue qué botón se pagó, sólo "hubo un pago nuevo".
String cachedUltimoPagoAt = "";
bool ultimoPagoInicializado = false;
bool pagoAcreditadoPendiente = false;
unsigned long overlayPagoAcreditadoDesde = 0;
static const unsigned long DUR_PAGO_ACREDITADO_MS = 6000;

// ============================================================================
//                          WIFIMANAGER (sólo bajo demanda)
// ============================================================================
WiFiManager wm;

// ============================================================================
//            PERSISTENCIA MANUAL DE CREDENCIALES WIFI + CÓDIGO
// ============================================================================
Preferences prefs;
static const char *PREFS_NS = "display";
static const char *PREFS_KEY_SSID = "ssid";
static const char *PREFS_KEY_PASS = "pass";
static const char *PREFS_KEY_CODIGO = "pair_code";

void guardarCredencialesWifi(const String &ssid, const String &pass) {
  if (ssid.length() == 0) {
    return;
  }
  prefs.begin(PREFS_NS, false);
  prefs.putString(PREFS_KEY_SSID, ssid);
  prefs.putString(PREFS_KEY_PASS, pass);
  prefs.end();
}

bool leerCredencialesWifi(String &ssidOut, String &passOut) {
  prefs.begin(PREFS_NS, true);
  ssidOut = prefs.getString(PREFS_KEY_SSID, "");
  passOut = prefs.getString(PREFS_KEY_PASS, "");
  prefs.end();
  return ssidOut.length() > 0;
}

void guardarCodigoEmparejamiento(const String &codigo) {
  prefs.begin(PREFS_NS, false);
  prefs.putString(PREFS_KEY_CODIGO, codigo);
  prefs.end();
}

String leerCodigoEmparejamiento() {
  prefs.begin(PREFS_NS, true);
  String codigo = prefs.getString(PREFS_KEY_CODIGO, "");
  prefs.end();
  return codigo;
}

String pairingCode = "";

// ============================================================================
//                          UTILIDADES DE LOG
// ============================================================================
void logLineFwd(const String &s) {
  if (DEBUG_LOG) Serial.println(s);
}
#define logLine logLineFwd

// ============================================================================
//                    TEXTO / FORMATO
// ============================================================================
void centrarTexto(const String &texto, int y, uint16_t color, uint8_t size) {
  gfx->setTextSize(size);
  gfx->setTextColor(color);
  int16_t x1, y1;
  uint16_t w, h;
  gfx->getTextBounds(texto, 0, 0, &x1, &y1, &w, &h);
  int x = (SCREEN_WIDTH - (int)w) / 2;
  gfx->setCursor(x, y);
  gfx->print(texto);
}

void textoEn(const String &texto, int x, int y, uint16_t color, uint8_t size) {
  gfx->setTextSize(size);
  gfx->setTextColor(color);
  gfx->setCursor(x, y);
  gfx->print(texto);
}

/** NUEVO v1.2.0 — "negrita falsa": la fuente por defecto de GFX no tiene
 * variante bold, así que se redibuja el texto 1px corrido a la derecha
 * para engrosar el trazo (truco clásico en displays embebidos sin fuentes
 * bold nativas). Sólo se usa en el subtítulo del menú, que el dueño pidió
 * "más en negrita" porque se notaba poco. */
void centrarTextoNegrita(const String &texto, int y, uint16_t color, uint8_t size) {
  centrarTexto(texto, y, color, size);
  gfx->setTextSize(size);
  gfx->setTextColor(color);
  int16_t x1, y1;
  uint16_t w, h;
  gfx->getTextBounds(texto, 0, 0, &x1, &y1, &w, &h);
  int x = (SCREEN_WIDTH - (int)w) / 2;
  gfx->setCursor(x + 1, y);
  gfx->print(texto);
}

/** NUEVO v1.2.0 — título "NexoQR" del menú: en vez de un degradado píxel a
 * píxel real (que necesitaría leer/escribir el framebuffer del canvas con
 * una API que no podemos confirmar sin compilador local — acá no hay
 * arduino-cli para probarlo), se dibuja "Nexo" en azul de marca y "QR" en
 * violeta de marca, una al lado de la otra — mismo criterio que usa el
 * propio isotipo real, que también separa esos dos colores. */
void dibujarTituloNexoQR(int y, uint8_t size, uint16_t colorA, uint16_t colorB) {
  gfx->setTextSize(size);
  int16_t x1, y1;
  uint16_t w1, h1, w2, h2;
  gfx->getTextBounds("Nexo", 0, 0, &x1, &y1, &w1, &h1);
  gfx->getTextBounds("QR", 0, 0, &x1, &y1, &w2, &h2);
  int totalW = (int)w1 + (int)w2;
  int x = (SCREEN_WIDTH - totalW) / 2;
  textoEn("Nexo", x, y, colorA, size);
  textoEn("QR", x + (int)w1, y, colorB, size);
}

/** "$1.200" — separador de miles con punto, sin decimales (los montos de
 * fichas siempre son números redondos en pesos). */
String formatearMonto(double monto) {
  long entero = (long)(monto + 0.5);
  String digitos = String(entero);
  String resultado = "";
  int contador = 0;
  for (int i = digitos.length() - 1; i >= 0; i--) {
    resultado = digitos[i] + resultado;
    contador++;
    if (contador % 3 == 0 && i != 0) resultado = "." + resultado;
  }
  return "$" + resultado;
}

/** Rectángulo con degradé vertical simple (de colorArriba a colorAbajo) —
 * la librería gráfica no tiene gradientes nativos, así que se arma a
 * mano interpolando RGB565 fila por fila. Quedan esquinas CUADRADAS acá
 * (ver redondearEsquinas() más abajo para redondearlas después, sin tener
 * que recortar el degradé fila por fila). Se llama una sola vez por cada
 * vez que se redibuja la pantalla (menú/detalle de botón), nunca en un
 * loop de animación, así que el costo es insignificante aunque sea pixel
 * a pixel por fila. */
void fillRectGradienteV(int x, int y, int w, int h, uint16_t colorArriba, uint16_t colorAbajo) {
  int r1 = (colorArriba >> 11) & 0x1F, g1 = (colorArriba >> 5) & 0x3F, b1 = colorArriba & 0x1F;
  int r2 = (colorAbajo >> 11) & 0x1F, g2 = (colorAbajo >> 5) & 0x3F, b2 = colorAbajo & 0x1F;
  for (int fila = 0; fila < h; fila++) {
    float t = (h <= 1) ? 0.0f : (float)fila / (float)(h - 1);
    int r = r1 + (int)((r2 - r1) * t + 0.5f);
    int g = g1 + (int)((g2 - g1) * t + 0.5f);
    int b = b1 + (int)((b2 - b1) * t + 0.5f);
    uint16_t color = ((r & 0x1F) << 11) | ((g & 0x3F) << 5) | (b & 0x1F);
    gfx->drawFastHLine(x, y + fila, w, color);
  }
}

/** NUEVO v1.2.2 — redondea las 4 esquinas de un rectángulo YA dibujado
 * (gradiente o liso): para cada esquina, cualquier píxel del cuadradito de
 * lado `radio` que caiga FUERA del cuarto de círculo inscripto se vuelve a
 * pintar con `colorFondo`. Mucho más simple que recortar el degradé fila
 * por fila con las esquinas ya redondeadas — acá se dibuja todo cuadrado
 * como siempre (fillRectGradienteV) y después se "muerden" las 4 puntas.
 * `colorFondo` tiene que ser el color de fondo real detrás del rectángulo
 * (en el menú, blanco) — la única esquina que podría notarse un poquito
 * distinta es si justo ahí pasaba el logo de fondo, pero a este radio tan
 * chico y con el logo tan tenue no se nota en la práctica. */
void redondearEsquinas(int x, int y, int w, int h, int radio, uint16_t colorFondo) {
  for (int dy = 0; dy < radio; dy++) {
    for (int dx = 0; dx < radio; dx++) {
      long distCuadrado = (long)(radio - dx) * (radio - dx) + (long)(radio - dy) * (radio - dy);
      if (distCuadrado <= (long)radio * radio) continue; // adentro del circulo, se deja como esta
      gfx->drawPixel(x + dx, y + dy, colorFondo);                   // arriba-izquierda
      gfx->drawPixel(x + w - 1 - dx, y + dy, colorFondo);           // arriba-derecha
      gfx->drawPixel(x + dx, y + h - 1 - dy, colorFondo);           // abajo-izquierda
      gfx->drawPixel(x + w - 1 - dx, y + h - 1 - dy, colorFondo);   // abajo-derecha
    }
  }
}

// ============================================================================
//                    ISOTIPO NexoQR (marcadores de esquina de QR)
// ============================================================================
// Mismo ícono vectorial que ya usa la pantalla de cafetera (reproduce el
// motivo de marcadores de esquina del logo real en un solo color, la
// librería gráfica no tiene degradé para íconos chicos) — acá se dibuja
// SIEMPRE así, sin el paso intermedio de buscar un .BIN en una SD: esta
// pantalla no usa microSD, no hace falta provisionar nada por unidad.
void dibujarLogoNexoQR(int x, int y, int size, uint16_t color) {
  int lado = size * 7 / 24;
  int offA = size * 3 / 24;
  int offB = size * 14 / 24;
  int radio = max(1, lado / 4);
  int grosor = max(1, size / 14);
  for (int g = 0; g < grosor; g++) {
    gfx->drawRoundRect(x + offA - g, y + offA - g, lado + g * 2, lado + g * 2, radio, color);
    gfx->drawRoundRect(x + offB - g, y + offA - g, lado + g * 2, lado + g * 2, radio, color);
    gfx->drawRoundRect(x + offA - g, y + offB - g, lado + g * 2, lado + g * 2, radio, color);
  }
}

// ============================================================================
//   microSD — logo de Nexo, NUEVO v1.1.0 (mismo mecanismo que cafetera
//   v2.5.0+, ver qrcade_cafetera_display_v2.5.1, pero sólo para este UN
//   logo global — garra no tiene "logo del cliente" por máquina)
// ============================================================================
bool sdDisponible = false;
static const char *RUTA_LOGO_NEXO = "/LOGO2.BIN"; // 320x480 RGB565 crudo, mismo formato/endpoint que cafetera
long logoNexoVersionCache = 0;

bool inicializarSD() {
  sdSPI.begin(SD_SCK, SD_MISO, SD_MOSI, SD_CS);

  if (SD.begin(SD_CS, sdSPI)) {
    logLine(">> microSD detectada OK.");
    return true;
  }

  // Reintento a una frecuencia más baja — con tarjetas/cableado marginales
  // a veces falla al default (~4MHz) pero anda bien más lento.
  SD.end();
  delay(50);
  if (SD.begin(SD_CS, sdSPI, 1000000)) {
    logLine(">> microSD detectada OK a 1MHz.");
    return true;
  }

  logLine("!! No se detecto tarjeta microSD (probado a velocidad normal y a 1MHz). " +
          String("Si no hay SD, esta pantalla sigue funcionando igual que v1.0.0 ") +
          "(logo vectorial de siempre).");
  return false;
}

long leerVersionDesdeSD(const char *ruta) {
  if (!SD.exists(ruta)) return 0;
  File f = SD.open(ruta, FILE_READ);
  if (!f) return 0;
  String s = f.readString();
  f.close();
  return s.toInt();
}

void guardarVersionEnSD(const char *ruta, long version) {
  File f = SD.open(ruta, FILE_WRITE);
  if (!f) {
    logLine("!! logo: no se pudo guardar la version en " + String(ruta));
    return;
  }
  f.print(version);
  f.close();
}

/** Descarga un .BIN (320x480 RGB565 crudo) desde `url` y lo guarda en
 * `rutaSD` — idéntico a descargarLogoASD() de cafetera: escribe primero a
 * un temporal y sólo reemplaza el archivo final si la descarga terminó
 * completa y con el tamaño exacto esperado, así una descarga cortada a
 * mitad de camino nunca deja el logo actual roto. */
bool descargarLogoASD(const char *url, const char *rutaSD) {
  if (url == nullptr || strlen(url) == 0) return false;

  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  http.setTimeout(15000);

  if (!http.begin(client, url)) {
    logLine("!! logo: no se pudo iniciar la descarga de " + String(url));
    return false;
  }

  int codigoHttp = http.GET();
  if (codigoHttp != 200) {
    logLine("!! logo: HTTP " + String(codigoHttp) + " descargando " + String(url));
    http.end();
    return false;
  }

  const size_t esperado = (size_t)SCREEN_WIDTH * SCREEN_HEIGHT * 2;
  int tamanoAnunciado = http.getSize();
  if (tamanoAnunciado > 0 && (size_t)tamanoAnunciado != esperado) {
    logLine("!! logo: tamano inesperado en " + String(url) + " (" + String(tamanoAnunciado) +
            " bytes, se esperaban " + String((unsigned long)esperado) + ").");
    http.end();
    return false;
  }

  String rutaTmp = String(rutaSD) + ".tmp";
  SD.remove(rutaTmp);
  File f = SD.open(rutaTmp, FILE_WRITE);
  if (!f) {
    logLine("!! logo: no se pudo abrir " + rutaTmp + " para escribir en la SD.");
    http.end();
    return false;
  }

  WiFiClient *stream = http.getStreamPtr();
  uint8_t buf[1024];
  size_t totalEscrito = 0;
  unsigned long tSinDatos = millis();
  const unsigned long TIMEOUT_SIN_DATOS_MS = 20000;

  while (http.connected() && totalEscrito < esperado) {
    size_t disponibles = stream->available();
    if (disponibles > 0) {
      size_t aLeer = disponibles < sizeof(buf) ? disponibles : sizeof(buf);
      size_t leidos = stream->readBytes(buf, aLeer);
      if (leidos > 0) {
        f.write(buf, leidos);
        totalEscrito += leidos;
        tSinDatos = millis();
      }
    } else {
      if (millis() - tSinDatos > TIMEOUT_SIN_DATOS_MS) {
        logLine("!! logo: timeout descargando " + String(url) + " (" +
                String((unsigned long)totalEscrito) + "/" + String((unsigned long)esperado) +
                " bytes).");
        f.close();
        SD.remove(rutaTmp);
        http.end();
        return false;
      }
      delay(5);
      esp_task_wdt_reset();
    }
  }
  f.close();
  http.end();

  if (totalEscrito != esperado) {
    logLine("!! logo: descarga incompleta de " + String(url) + " (" +
            String((unsigned long)totalEscrito) + "/" + String((unsigned long)esperado) +
            " bytes).");
    SD.remove(rutaTmp);
    return false;
  }

  SD.remove(rutaSD);
  if (!SD.rename(rutaTmp, rutaSD)) {
    logLine("!! logo: no se pudo renombrar " + rutaTmp + " a " + String(rutaSD));
    return false;
  }

  logLine(">> logo actualizado: " + String(rutaSD));
  return true;
}

/** Compara la version que acaba de llegar en el poll contra la ya guardada
 * y, si cambió, descarga el .BIN nuevo — idéntico a verificarYActualizarLogo
 * de cafetera. Si `urlNueva` viene vacía/null (nunca se subió nada desde
 * /admin/firmware) no hace nada. Si la descarga falla, tampoco actualiza la
 * version cacheada — se reintenta solo en el próximo poll. */
void verificarYActualizarLogoNexo(const char *urlNueva, long versionNueva) {
  if (urlNueva == nullptr || strlen(urlNueva) == 0) return;
  if (versionNueva <= 0 || versionNueva == logoNexoVersionCache) return;

  logLine(">> logo: version nueva (" + String(logoNexoVersionCache) + " -> " +
          String(versionNueva) + "), descargando...");

  if (descargarLogoASD(urlNueva, RUTA_LOGO_NEXO)) {
    logoNexoVersionCache = versionNueva;
    guardarVersionEnSD("/LOGO2VER.TXT", logoNexoVersionCache);
  }
}

/** Vuelca un .BIN (320x480 RGB565 big-endian) completo a pantalla, sin
 * escalar — para el splash a pantalla completa del boot. Devuelve false
 * ante cualquier problema (SD no disponible, archivo faltante/tamaño
 * incorrecto, lectura cortada) sin romper nada: el llamador cae al splash
 * vectorial de siempre. */
bool dibujarImagenDesdeSD(const char *ruta, int w, int h) {
  File f = SD.open(ruta, FILE_READ);
  if (!f) return false;

  const size_t esperado = (size_t)w * h * 2;
  if ((size_t)f.size() != esperado) {
    logLine("!! " + String(ruta) + ": tamano inesperado.");
    f.close();
    return false;
  }

  uint8_t filaBytes[SCREEN_WIDTH * 2];
  uint16_t filaPixeles[SCREEN_WIDTH];
  size_t bytesPorFila = (size_t)w * 2;

  for (int fila = 0; fila < h; fila++) {
    size_t leidos = f.read(filaBytes, bytesPorFila);
    if (leidos != bytesPorFila) {
      logLine("!! " + String(ruta) + ": lectura incompleta en fila " + String(fila) + ".");
      f.close();
      return false;
    }
    for (int px = 0; px < w; px++) {
      filaPixeles[px] = ((uint16_t)filaBytes[px * 2] << 8) | filaBytes[px * 2 + 1];
    }
    gfx->draw16bitRGBBitmap(0, fila, filaPixeles, w, 1);
    if ((fila & 0x3F) == 0) esp_task_wdt_reset();
  }

  f.close();
  return true;
}

/** NUEVO v1.2.0 — fondo tenue para la pantalla de MENÚ (ver mockup
 * aprobado por el dueño): mezcla cada píxel del .BIN hacia blanco según
 * `opacidad` (0.0 = blanco puro, 1.0 = color original sin mezclar), en vez
 * de volcarlo tal cual. Mismo patrón de lectura secuencial sin seeks que
 * dibujarImagenDesdeSD() — acá tampoco hay escalado (el .BIN ya es
 * 320x480, el tamaño de la pantalla), sólo se interpola el color de cada
 * píxel antes de dibujarlo. Devuelve false ante cualquier problema (SD no
 * disponible, archivo faltante/tamaño incorrecto, lectura cortada): el
 * llamador se queda con la pantalla blanca lisa, sin watermark — nunca
 * rompe nada. */
bool dibujarLogoFondoClaro(const char *ruta, float opacidad) {
  const size_t esperado = (size_t)SCREEN_WIDTH * SCREEN_HEIGHT * 2;
  File f = SD.open(ruta, FILE_READ);
  if (!f) return false;
  if ((size_t)f.size() != esperado) {
    f.close();
    return false;
  }

  uint8_t filaBytes[SCREEN_WIDTH * 2];
  uint16_t filaPixeles[SCREEN_WIDTH];

  for (int fila = 0; fila < SCREEN_HEIGHT; fila++) {
    size_t leidos = f.read(filaBytes, sizeof(filaBytes));
    if (leidos != sizeof(filaBytes)) {
      f.close();
      return false;
    }
    for (int px = 0; px < SCREEN_WIDTH; px++) {
      uint16_t pixelOrigen = ((uint16_t)filaBytes[px * 2] << 8) | filaBytes[px * 2 + 1];
      uint8_t r5 = (pixelOrigen >> 11) & 0x1F;
      uint8_t g6 = (pixelOrigen >> 5) & 0x3F;
      uint8_t b5 = pixelOrigen & 0x1F;
      uint8_t r8 = (r5 << 3) | (r5 >> 2);
      uint8_t g8 = (g6 << 2) | (g6 >> 4);
      uint8_t b8 = (b5 << 3) | (b5 >> 2);
      uint8_t r = (uint8_t)(255 - (255 - r8) * opacidad);
      uint8_t g = (uint8_t)(255 - (255 - g8) * opacidad);
      uint8_t b = (uint8_t)(255 - (255 - b8) * opacidad);
      filaPixeles[px] = ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3);
    }
    gfx->draw16bitRGBBitmap(0, fila, filaPixeles, SCREEN_WIDTH, 1);
    if ((fila & 0x3F) == 0) esp_task_wdt_reset();
  }

  f.close();
  return true;
}

/** Badge chico CON el logo real: a diferencia del primer intento
 * (nearest-neighbor, feo — un píxel al azar por celda), acá se promedia
 * TODO el bloque de píxeles de origen que cae en cada celda del badge
 * (area-average, una sola pasada secuencial por el archivo, sin
 * seeks — mismo costo de lectura que mostrarLogoPantallaCompleta) y
 * además reemplaza el fondo blanco del .BIN (pensado para la pantalla
 * clara de cafetera) por `colorFondo` (el oscuro del tema de garra), así
 * se ve como si el logo tuviera transparencia. Devuelve false si la SD
 * no está, falta el archivo, o el tamaño no es el esperado — el llamador
 * cae al vector de siempre. */
void volcarFilaBadge(int x, int y, int size, int filaDestino, uint16_t colorFondo,
                      uint32_t *accR, uint32_t *accG, uint32_t *accB, uint16_t *cuenta) {
  for (int bx = 0; bx < size; bx++) {
    if (cuenta[bx] == 0) continue;
    uint8_t r8 = (uint8_t)(accR[bx] / cuenta[bx]);
    uint8_t g8 = (uint8_t)(accG[bx] / cuenta[bx]);
    uint8_t b8 = (uint8_t)(accB[bx] / cuenta[bx]);
    uint16_t pixel;
    if (r8 > 235 && g8 > 235 && b8 > 235) {
      pixel = colorFondo; // "transparenta" el fondo blanco del .BIN
    } else {
      pixel = ((r8 & 0xF8) << 8) | ((g8 & 0xFC) << 3) | (b8 >> 3);
    }
    gfx->drawPixel(x + bx, y + filaDestino, pixel);
  }
  for (int bx = 0; bx < size; bx++) {
    accR[bx] = 0; accG[bx] = 0; accB[bx] = 0; cuenta[bx] = 0;
  }
}

bool dibujarLogoEscaladoPromediado(const char *ruta, int x, int y, int size, uint16_t colorFondo) {
  const size_t esperado = (size_t)SCREEN_WIDTH * SCREEN_HEIGHT * 2;
  File f = SD.open(ruta, FILE_READ);
  if (!f) return false;
  if ((size_t)f.size() != esperado) {
    f.close();
    return false;
  }

  // Acumuladores por columna de destino, para la banda de filas de
  // origen que cae en la fila de destino actual.
  if (size > 64) size = 64; // badges de esta pantalla siempre son mucho mas chicos, es sólo un límite de seguridad
  uint32_t accR[64] = {0}, accG[64] = {0}, accB[64] = {0};
  uint16_t cuenta[64] = {0};

  uint8_t filaBytes[SCREEN_WIDTH * 2];
  int filaDestinoActual = 0;

  for (int srcY = 0; srcY < SCREEN_HEIGHT; srcY++) {
    size_t leidos = f.read(filaBytes, sizeof(filaBytes));
    if (leidos != sizeof(filaBytes)) {
      f.close();
      return false;
    }

    int filaDestino = srcY * size / SCREEN_HEIGHT;
    if (filaDestino != filaDestinoActual) {
      volcarFilaBadge(x, y, size, filaDestinoActual, colorFondo, accR, accG, accB, cuenta);
      filaDestinoActual = filaDestino;
    }

    for (int srcX = 0; srcX < SCREEN_WIDTH; srcX++) {
      uint16_t pixelOrigen = ((uint16_t)filaBytes[srcX * 2] << 8) | filaBytes[srcX * 2 + 1];
      uint8_t r5 = (pixelOrigen >> 11) & 0x1F;
      uint8_t g6 = (pixelOrigen >> 5) & 0x3F;
      uint8_t b5 = pixelOrigen & 0x1F;
      uint8_t r8 = (r5 << 3) | (r5 >> 2);
      uint8_t g8 = (g6 << 2) | (g6 >> 4);
      uint8_t b8 = (b5 << 3) | (b5 >> 2);

      int destCol = srcX * size / SCREEN_WIDTH;
      accR[destCol] += r8;
      accG[destCol] += g8;
      accB[destCol] += b8;
      cuenta[destCol]++;
    }

    if ((srcY & 0x1F) == 0) esp_task_wdt_reset();
  }
  volcarFilaBadge(x, y, size, filaDestinoActual, colorFondo, accR, accG, accB, cuenta); // última banda

  f.close();
  return true;
}

/** Badge de marca: usa el logo real (promediado + fondo transparentado)
 * si está disponible; si no (sin SD, sin logo subido todavía, o falló la
 * lectura), cae sola al ícono vectorial de siempre — nunca deja el
 * espacio vacío. */
void dibujarLogoMarca(int x, int y, int size, uint16_t colorRespaldo, uint16_t colorFondo) {
  if (sdDisponible && dibujarLogoEscaladoPromediado(RUTA_LOGO_NEXO, x, y, size, colorFondo)) {
    return;
  }
  dibujarLogoNexoQR(x, y, size, colorRespaldo);
}

/** Splash a pantalla completa con el logo real, para el arranque — misma
 * idea que mostrarLogoPantallaCompleta() de cafetera. Devuelve false si no
 * hay logo disponible (SD, archivo, o lectura): el caller cae al splash
 * vectorial de dibujarPantallaBoot() de siempre. */
bool mostrarLogoPantallaCompleta() {
  if (!sdDisponible) return false;
  if (!dibujarImagenDesdeSD(RUTA_LOGO_NEXO, SCREEN_WIDTH, SCREEN_HEIGHT)) return false;
  gfx->flush();
  return true;
}

// ============================================================================
//                    MOTOR DE QR (sin cambios vs. cafetera)
// ============================================================================
static const uint16_t QR_BYTE_CAPACITY_ECC_LOW[] = {
    17, 32, 53, 78, 106, 134, 154, 192, 230, 271,
   321, 367, 425, 458, 520, 586, 644, 718, 792, 858
};
#define QR_VERSION_MAX 20

int versionMinimaNecesaria(uint16_t largoDato) {
  for (int v = 1; v <= QR_VERSION_MAX; v++) {
    if (QR_BYTE_CAPACITY_ECC_LOW[v - 1] >= largoDato) return v;
  }
  return 0;
}

/** Dibuja el QR dentro de un cuadro de maxSizePx, arrancando en offsetYTop.
 * Siempre en una tarjeta BLANCA (igual que cafetera) aunque el fondo de
 * la pantalla sea oscuro — así el QR siempre tiene el contraste que
 * necesita cualquier lector. Devuelve el lado real ocupado. */
int dibujarQREnCuadro(const String &data, int maxSizePx, int offsetYTop) {
  if (data.length() == 0) return 0;

  int versionUsada = versionMinimaNecesaria(data.length());
  if (versionUsada == 0) {
    logLine("!! QR: dato demasiado largo.");
    return 0;
  }

  uint8_t qrcodeData[qrcode_getBufferSize(versionUsada)];
  QRCode qrcode;
  int8_t resultado = qrcode_initText(&qrcode, qrcodeData, versionUsada, ECC_LOW, data.c_str());
  if (resultado != 0) {
    logLine("!! QR: error generando (codigo " + String(resultado) + ").");
    return 0;
  }

  const int QUIET_ZONE_MODULES = 3;
  int totalModulosConZona = qrcode.size + QUIET_ZONE_MODULES * 2;
  int pixelPorModulo = maxSizePx / totalModulosConZona;
  if (pixelPorModulo < 1) pixelPorModulo = 1;

  int totalPxQR = pixelPorModulo * qrcode.size;
  int cuadroLado = totalPxQR + pixelPorModulo * QUIET_ZONE_MODULES * 2;
  int cuadroX = (SCREEN_WIDTH - cuadroLado) / 2;

  gfx->fillRoundRect(cuadroX, offsetYTop, cuadroLado, cuadroLado, 6, COLOR_BLANCO);
  gfx->drawRoundRect(cuadroX, offsetYTop, cuadroLado, cuadroLado, 6, COLOR_GRIS);

  int offsetX = (SCREEN_WIDTH - totalPxQR) / 2;
  int offsetY = offsetYTop + pixelPorModulo * QUIET_ZONE_MODULES;

  for (uint8_t y = 0; y < qrcode.size; y++) {
    for (uint8_t x = 0; x < qrcode.size; x++) {
      if (qrcode_getModule(&qrcode, x, y)) {
        gfx->fillRect(offsetX + x * pixelPorModulo, offsetY + y * pixelPorModulo,
                     pixelPorModulo, pixelPorModulo, COLOR_NEGRO);
      }
    }
  }

  return cuadroLado;
}

// ============================================================================
//                    MENÚ DE BOTONES (pantalla "de reposo")
// ============================================================================
// Layout compartido por el dibujo Y el hit-test del touch — mismo patrón
// que usaba layoutTecladoPin() en cafetera (nunca calcular la geometría
// dos veces de formas distintas, eso es lo que genera bugs de "el toque
// no coincide con el botón dibujado").
int menuBotonY[3];
int menuBotonH = 0;
int menuBotonSlot[3]; // slot real (1..3) de cada fila visible
int menuBotonCount = 0;
static const int MENU_MARGEN_LADOS = 20;
static const int MENU_HEADER_BOTTOM = 150;
static const int MENU_MARGEN_INFERIOR = 24;
static const int MENU_GAP = 14;

void calcularLayoutMenu() {
  menuBotonCount = 0;
  for (int i = 0; i < 3; i++) {
    if (cachedBotones[i].nombre.length() > 0 && cachedBotones[i].monto > 0) {
      menuBotonSlot[menuBotonCount] = i + 1;
      menuBotonCount++;
    }
  }
  if (menuBotonCount == 0) return;

  int disponible = SCREEN_HEIGHT - MENU_HEADER_BOTTOM - MENU_MARGEN_INFERIOR;
  menuBotonH = (disponible - MENU_GAP * (menuBotonCount - 1)) / menuBotonCount;
  for (int i = 0; i < menuBotonCount; i++) {
    menuBotonY[i] = MENU_HEADER_BOTTOM + i * (menuBotonH + MENU_GAP);
  }
}

/** Devuelve el slot (1..3) tocado en el menú, o 0 si el toque no cayó
 * sobre ningún botón visible. */
int slotTocadoEnMenu(int x, int y) {
  int w = SCREEN_WIDTH - MENU_MARGEN_LADOS * 2;
  for (int i = 0; i < menuBotonCount; i++) {
    if (x >= MENU_MARGEN_LADOS && x <= MENU_MARGEN_LADOS + w &&
        y >= menuBotonY[i] && y <= menuBotonY[i] + menuBotonH) {
      return menuBotonSlot[i];
    }
  }
  return 0;
}

void dibujarPantallaMenu() {
  calcularLayoutMenu();

  // NUEVO v1.2.0 — pantalla de menú con fondo blanco y el logo real de
  // Nexo muy tenue de fondo (ver mockup aprobado por el dueño). Si no hay
  // SD o todavía no se subió ningún logo, queda blanca lisa — nunca rompe
  // nada, igual que el resto de los usos de la SD en este firmware.
  gfx->fillScreen(COLOR_BLANCO);
  if (sdDisponible) {
    dibujarLogoFondoClaro(RUTA_LOGO_NEXO, 0.45f);
  }

  dibujarTituloNexoQR(30, 3, COLOR_BRAND, COLOR_BRAND_2);
  centrarTextoNegrita("Elegi cuantas fichas queres", 68, COLOR_INK_MUTED_CLARO, 1);

  if (menuBotonCount == 0) {
    centrarTexto("Todavia no hay", SCREEN_HEIGHT / 2 - 10, COLOR_INK_MUTED_CLARO, 2);
    centrarTexto("botones configurados", SCREEN_HEIGHT / 2 + 20, COLOR_INK_MUTED_CLARO, 2);
    gfx->flush();
    return;
  }

  int w = SCREEN_WIDTH - MENU_MARGEN_LADOS * 2;
  for (int i = 0; i < menuBotonCount; i++) {
    int slot = menuBotonSlot[i];
    const BotonFicha &b = cachedBotones[slot - 1];

    // NUEVO v1.2.1 — amarillo / verde / rojo, en ese orden fijo (1er, 2do
    // y 3er botón visible de arriba a abajo), en vez del degradé azul-
    // violeta de marca que usaban los 3 por igual.
    uint16_t colorBotonArriba, colorBotonAbajo;
    switch (i) {
      case 0: colorBotonArriba = COLOR_BOTON_AMARILLO_1; colorBotonAbajo = COLOR_BOTON_AMARILLO_2; break;
      case 1: colorBotonArriba = COLOR_BOTON_VERDE_1;    colorBotonAbajo = COLOR_BOTON_VERDE_2;    break;
      default: colorBotonArriba = COLOR_BOTON_ROJO_1;    colorBotonAbajo = COLOR_BOTON_ROJO_2;     break;
    }
    fillRectGradienteV(MENU_MARGEN_LADOS, menuBotonY[i], w, menuBotonH, colorBotonArriba, colorBotonAbajo);
    // NUEVO v1.2.2 — vértices redondeados (en el mockup aprobado ya se
    // veían así, en la pantalla quedaban cuadrados porque fillRectGradienteV
    // nunca los redondeaba). Fondo real detrás del botón: blanco.
    redondearEsquinas(MENU_MARGEN_LADOS, menuBotonY[i], w, menuBotonH, 10, COLOR_BLANCO);

    textoEn(b.nombre, MENU_MARGEN_LADOS + 20, menuBotonY[i] + menuBotonH / 2 - 8, COLOR_BLANCO, 2);

    String montoTxt = formatearMonto(b.monto);
    int16_t x1, y1; uint16_t tw, th;
    gfx->setTextSize(2);
    gfx->getTextBounds(montoTxt, 0, 0, &x1, &y1, &tw, &th);
    textoEn(montoTxt, MENU_MARGEN_LADOS + w - 20 - (int)tw, menuBotonY[i] + menuBotonH / 2 - 8, COLOR_BLANCO, 2);
  }
  gfx->flush();
}

// ============================================================================
//                    DETALLE DE UN BOTÓN (su QR de precio fijo)
// ============================================================================
// Franja superior entera (y < FRANJA_VOLVER_ALTO) es "‹ Volver" — hit
// zone generosa a propósito, igual de criterio que el "Cancelar" del
// teclado de PIN de cafetera.
static const int FRANJA_VOLVER_ALTO = 70;

void dibujarPantallaBotonQR(int slot) {
  const BotonFicha &b = cachedBotones[slot - 1];

  gfx->fillScreen(COLOR_SIDEBAR);
  textoEn("< Volver", 24, 30, COLOR_INK_MUTED, 2);

  int16_t x1, y1; uint16_t tw, th;
  gfx->setTextSize(2);
  gfx->getTextBounds(b.nombre, 0, 0, &x1, &y1, &tw, &th);
  int chipW = (int)tw + 28, chipH = (int)th + 18;
  int chipX = SCREEN_WIDTH - 24 - chipW, chipY = 18;
  fillRectGradienteV(chipX, chipY, chipW, chipH, COLOR_BRAND, COLOR_BRAND_2);
  textoEn(b.nombre, chipX + 14, chipY + 9, COLOR_BLANCO, 2);

  const int footerY = SCREEN_HEIGHT - 110;
  const int headerBottom = 90;
  int disponible = footerY - headerBottom;
  int maxQrPx = min(disponible, SCREEN_WIDTH - 60);
  int lado = dibujarQREnCuadro(b.qrData, maxQrPx, headerBottom + (disponible - maxQrPx) / 2);
  if (lado == 0) centrarTexto("Error QR", SCREEN_HEIGHT / 2, COLOR_INK, 2);

  gfx->fillRect(0, footerY, SCREEN_WIDTH, SCREEN_HEIGHT - footerY, COLOR_SURFACE);
  gfx->drawFastHLine(0, footerY, SCREEN_WIDTH, COLOR_LINE_SOFT);
  centrarTexto(formatearMonto(b.monto), footerY + 24, COLOR_INK, 3);
  centrarTexto("ESCANEA PARA PAGAR", footerY + 66, COLOR_INK_FAINT, 1);

  gfx->flush();
}

// ============================================================================
//                    AVISO "PAGO ACREDITADO" (check grande)
// ============================================================================
void iconoCheckGrande(int cx, int cy, uint16_t color) {
  for (int o = 0; o <= 3; o++) {
    gfx->drawLine(cx - 32, cy + o, cx - 8, cy + 26 + o, color);
    gfx->drawLine(cx - 8, cy + 26 + o, cx + 36, cy - 30 + o, color);
  }
}

void dibujarPantallaPagoAcreditado() {
  gfx->fillScreen(COLOR_OK_BG);
  iconoCheckGrande(SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2 - 110, COLOR_OK);
  centrarTexto("Pago acreditado", SCREEN_HEIGHT / 2 - 40, COLOR_OK, 3);
  centrarTexto("Disfruta tu juego", SCREEN_HEIGHT / 2 + 4, COLOR_INK_MUTED, 2);
  centrarTexto("NexoQR", SCREEN_HEIGHT - 50, COLOR_INK_FAINT, 2);
  gfx->flush();
}

/** Maneja un toque "nuevo" (ya con el debounce aplicado por el caller).
 * Nunca toca cachedBotones/etc — sólo lee, y sólo escribe las variables
 * del overlay. */
void manejarToque(int x, int y) {
  if (overlayActual == OVERLAY_PAGO_ACREDITADO) return; // se cierra sola, no es interactiva

  if (overlayActual == OVERLAY_BOTON_QR) {
    if (y < FRANJA_VOLVER_ALTO) {
      overlayActual = OVERLAY_NONE;
      overlayAnterior = OVERLAY_NONE;
      // Fuerza que el menú se redibuje YA (sin esto, al no haber un
      // ciclo/timer periódico como el slideshow de cafetera, la
      // pantalla quedaría con el QR viejo congelado hasta el próximo
      // cambio de estado real).
      previousState = SHOW_BOOT;
    }
    return;
  }

  if (currentState != SHOW_MENU) return;
  int slot = slotTocadoEnMenu(x, y);
  if (slot > 0) {
    overlayActual = OVERLAY_BOTON_QR;
    slotActivo = slot;
    overlayBotonDesde = millis();
  }
}

// ============================================================================
//                    PANTALLAS DE ESTADO (offline/pausa/etc.)
// ============================================================================
void dibujarPantallaBoot(const String &msg) {
  gfx->fillScreen(COLOR_SIDEBAR);
  const int iconSize = 56;
  dibujarLogoMarca(SCREEN_WIDTH / 2 - iconSize / 2, SCREEN_HEIGHT / 2 - 104, iconSize, COLOR_INK, COLOR_SIDEBAR);
  centrarTexto("NexoQR", SCREEN_HEIGHT / 2 - 6, COLOR_INK, 3);
  centrarTexto(msg, SCREEN_HEIGHT / 2 + 30, COLOR_INK_MUTED, 1);
  gfx->flush();
}

void dibujarPantallaOffline() {
  gfx->fillScreen(COLOR_ROJO);
  centrarTexto("Fuera de", SCREEN_HEIGHT / 2 - 40, COLOR_BLANCO, 3);
  centrarTexto("Servicio", SCREEN_HEIGHT / 2 + 10, COLOR_BLANCO, 3);
  centrarTexto("NexoQR", SCREEN_HEIGHT - 50, COLOR_BLANCO, 2);
  gfx->flush();
}

void dibujarPantallaPausada() {
  gfx->fillScreen(COLOR_SIDEBAR);
  centrarTexto("Maquina en", SCREEN_HEIGHT / 2 - 30, COLOR_INK_MUTED, 3);
  centrarTexto("pausa", SCREEN_HEIGHT / 2 + 20, COLOR_INK_MUTED, 3);
  centrarTexto("NexoQR", SCREEN_HEIGHT - 50, COLOR_INK, 2);
  gfx->flush();
}

void dibujarPantallaLimpiando() {
  gfx->fillScreen(COLOR_AMARILLO);
  centrarTexto("Maquina en", SCREEN_HEIGHT / 2 - 30, COLOR_NEGRO, 3);
  centrarTexto("mantenimiento", SCREEN_HEIGHT / 2 + 20, COLOR_NEGRO, 3);
  centrarTexto("Volvemos en un momento", SCREEN_HEIGHT / 2 + 64, COLOR_NEGRO, 1);
  centrarTexto("NexoQR", SCREEN_HEIGHT - 40, COLOR_NEGRO, 2);
  gfx->flush();
}

void dibujarPantallaSinCodigo() {
  gfx->fillScreen(COLOR_GRIS);
  centrarTexto("Falta cargar", SCREEN_HEIGHT / 2 - 50, COLOR_NEGRO, 2);
  centrarTexto("codigo de", SCREEN_HEIGHT / 2 - 20, COLOR_NEGRO, 2);
  centrarTexto("emparejamiento", SCREEN_HEIGHT / 2 + 10, COLOR_NEGRO, 2);
  centrarTexto("(boton BOOT 2s)", SCREEN_HEIGHT / 2 + 50, COLOR_NEGRO, 2);
  centrarTexto("NexoQR", SCREEN_HEIGHT - 50, COLOR_BRAND, 2);
  gfx->flush();
}

void dibujarPantallaCodigoInvalido() {
  gfx->fillScreen(COLOR_ROJO);
  centrarTexto("Codigo de", SCREEN_HEIGHT / 2 - 50, COLOR_BLANCO, 2);
  centrarTexto("emparejamiento", SCREEN_HEIGHT / 2 - 20, COLOR_BLANCO, 2);
  centrarTexto("invalido", SCREEN_HEIGHT / 2 + 10, COLOR_BLANCO, 2);
  centrarTexto("(boton BOOT 2s)", SCREEN_HEIGHT / 2 + 50, COLOR_BLANCO, 2);
  centrarTexto("NexoQR", SCREEN_HEIGHT - 50, COLOR_BLANCO, 2);
  gfx->flush();
}

void dibujarPantallaConfigPortal() {
  gfx->fillScreen(COLOR_BRAND);
  centrarTexto("Modo config.", SCREEN_HEIGHT / 2 - 50, COLOR_BLANCO, 3);
  centrarTexto("Conectate a:", SCREEN_HEIGHT / 2, COLOR_BLANCO, 2);
  centrarTexto("NexoQR_Garra", SCREEN_HEIGHT / 2 + 35, COLOR_AMARILLO, 2);
  gfx->flush();
}

// ============================================================================
//                    DISPATCHER DE PANTALLA
// ============================================================================
void actualizarPantalla() {
  // Salvoconducto de seguridad: el estado REAL de la máquina (pausada,
  // offline...) siempre tiene prioridad sobre el overlay de detalle de
  // botón — si currentState deja de ser SHOW_MENU por cualquier motivo
  // mientras había un QR de botón en pantalla, se corta ya.
  if (overlayActual != OVERLAY_NONE && currentState != SHOW_MENU) {
    overlayActual = OVERLAY_NONE;
  }

  // "Pago acreditado" — sólo se dispara si no hay YA otro overlay activo
  // (nunca interrumpe un QR de botón ya destapado) y sólo mientras se
  // está mostrando normalmente el menú.
  if (overlayActual == OVERLAY_NONE && pagoAcreditadoPendiente && currentState == SHOW_MENU) {
    pagoAcreditadoPendiente = false;
    overlayActual = OVERLAY_PAGO_ACREDITADO;
    overlayPagoAcreditadoDesde = millis();
  }

  if (overlayActual == OVERLAY_PAGO_ACREDITADO) {
    if (millis() - overlayPagoAcreditadoDesde >= DUR_PAGO_ACREDITADO_MS) {
      overlayActual = OVERLAY_NONE;
      overlayAnterior = OVERLAY_NONE;
      previousState = SHOW_BOOT; // fuerza que el menú se redibuje desde el principio
    } else {
      if (overlayAnterior != OVERLAY_PAGO_ACREDITADO) {
        overlayAnterior = OVERLAY_PAGO_ACREDITADO;
        dibujarPantallaPagoAcreditado();
      }
      return;
    }
  }

  if (overlayActual == OVERLAY_BOTON_QR) {
    if (millis() - overlayBotonDesde >= DUR_BOTON_QR_MS) {
      // Nadie tocó "Volver" — vuelve sola al menú después de un rato,
      // para que el QR de un cliente anterior no quede pegado en
      // pantalla esperando al siguiente.
      overlayActual = OVERLAY_NONE;
      overlayAnterior = OVERLAY_NONE;
      previousState = SHOW_BOOT;
    } else {
      if (overlayAnterior != OVERLAY_BOTON_QR) {
        overlayAnterior = OVERLAY_BOTON_QR;
        dibujarPantallaBotonQR(slotActivo);
      }
      return;
    }
  } else if (overlayActual == OVERLAY_NONE) {
    overlayAnterior = OVERLAY_NONE;
  }

  if (currentState == previousState) return;
  previousState = currentState;

  switch (currentState) {
    case SHOW_BOOT: return; // dibujada y mandada a pantalla a mano
    case SHOW_MENU: dibujarPantallaMenu(); break;
    case SHOW_OFFLINE: dibujarPantallaOffline(); break;
    case SHOW_PAUSADA: dibujarPantallaPausada(); break;
    case SHOW_LIMPIANDO: dibujarPantallaLimpiando(); break;
    case SHOW_SIN_CODIGO: dibujarPantallaSinCodigo(); break;
    case SHOW_CODIGO_INVALIDO: dibujarPantallaCodigoInvalido(); break;
    case SHOW_CONFIG_PORTAL: dibujarPantallaConfigPortal(); break;
  }
}

// ============================================================================
//          CONSULTA AL BACKEND (socket TLS crudo, nunca HTTPClient)
// ============================================================================
// Sin cambios vs. cafetera — mismo mecanismo probado.
bool consultarQR(const String &codigo, JsonDocument &respuesta, int &httpStatus) {
  const unsigned long CONNECT_TIMEOUT_MS = 5000;
  const unsigned long RESPUESTA_DEADLINE_MS = 6000;

  httpStatus = -1;

  WiFiClientSecure client;
  client.setInsecure();
  client.setTimeout(CONNECT_TIMEOUT_MS / 1000);

  if (!client.connect(BACKEND_HOST, BACKEND_PORT, CONNECT_TIMEOUT_MS)) {
    logLine("!! display: no se pudo conectar al backend. RSSI=" + String(WiFi.RSSI()) +
            " heapLibre=" + String(ESP.getFreeHeap()));
    return false;
  }

  String path = "/api/display/" + codigo + "/qr";
  String request = "GET " + path + " HTTP/1.1\r\n";
  request += "Host: " + String(BACKEND_HOST) + "\r\n";
  request += "Connection: close\r\n\r\n";

  client.print(request);

  unsigned long tEsperaInicio = millis();
  while (client.connected() && !client.available()) {
    if (millis() - tEsperaInicio > RESPUESTA_DEADLINE_MS) {
      logLine("!! display: timeout esperando respuesta.");
      client.stop();
      return false;
    }
    delay(10);
    esp_task_wdt_reset();
  }

  String statusLine = client.available() ? client.readStringUntil('\n') : "";
  statusLine.trim();
  int firstSpace = statusLine.indexOf(' ');
  if (firstSpace > 0) {
    httpStatus = statusLine.substring(firstSpace + 1, firstSpace + 4).toInt();
  }

  bool chunked = false;
  unsigned long tHeaders0 = millis();
  while (client.connected() || client.available()) {
    if (millis() - tHeaders0 > RESPUESTA_DEADLINE_MS) {
      logLine("!! display: timeout leyendo headers.");
      client.stop();
      return false;
    }
    if (!client.available()) { delay(5); continue; }
    String linea = client.readStringUntil('\n');
    linea.trim();
    if (linea.indexOf("Transfer-Encoding: chunked") >= 0) chunked = true;
    if (linea.length() == 0) break;
  }

  String payload = "";
  payload.reserve(1536);
  unsigned long tLectura0 = millis();
  while ((client.connected() || client.available()) &&
         millis() - tLectura0 < RESPUESTA_DEADLINE_MS) {
    while (client.available()) {
      payload += (char)client.read();
    }
    if (!client.connected() && !client.available()) break;
  }
  client.stop();

  if (chunked) {
    int inicio = payload.indexOf('{');
    int fin = payload.lastIndexOf('}');
    if (inicio >= 0 && fin > inicio) {
      payload = payload.substring(inicio, fin + 1);
    }
  }

  if (DEBUG_LOG) {
    logLine("---- display " + statusLine);
    logLine(payload);
  }

  if (payload.length() == 0) {
    logLine("!! display: respuesta vacia.");
    return false;
  }

  DeserializationError err = deserializeJson(respuesta, payload);
  if (err) {
    logLine("!! display: no se pudo parsear el JSON de respuesta.");
    return false;
  }
  return true;
}

void hacerPoll() {
  if (pairingCode.length() == 0) {
    pollStatus = "sin_codigo";
    return;
  }

  // Hasta 3 QR (uno por botón) en el array "botones" — cada EMV crudo
  // ronda ~300-400 caracteres, por eso el buffer queda más grande que
  // el de cafetera (que sólo llevaba 2 QR sueltos, no un array).
  StaticJsonDocument<3072> doc;
  int httpStatus = -1;
  bool ok = consultarQR(pairingCode, doc, httpStatus);

  if (!ok) {
    pollFailCount++;
    return;
  }
  pollOkCount++;

  if (httpStatus == 404) {
    pollStatus = "no_encontrado";
    return;
  }
  if (httpStatus != 200) {
    logLine("!! display: status HTTP inesperado: " + String(httpStatus));
    return;
  }

  pollStatus = "ok";
  devicePaused = doc["is_paused"] | false;
  // Ver comentario junto a cachedIsCleaning más arriba — en garra hoy
  // siempre llega false, se deja el campo por compatibilidad futura.
  cachedIsCleaning = doc["is_cleaning"] | false;

  // Logo de Nexo — NUEVO v1.1.0, ver sección microSD más arriba. Igual
  // que cafetera: si el admin nunca subió nada desde /admin/firmware,
  // estos dos campos vienen null y no se hace nada (el logo vectorial de
  // siempre sigue andando). La version viaja en SEGUNDOS (no milisegundos
  // — un "long" acá es de 32 bits), ya ajustado en el backend.
  if (sdDisponible) {
    const char *logoNexoUrl = doc["logo_nexo_url"] | (const char *)nullptr;
    long logoNexoVerNueva = doc["logo_nexo_version"] | (long)0;
    verificarYActualizarLogoNexo(logoNexoUrl, logoNexoVerNueva);
  }

  // "Botones de fichas" — ver migración 0022 y api/display/[code]/qr.
  // El backend ya filtra ahí los que no tienen nombre/monto/qr, así que
  // acá sólo hace falta copiar lo que venga (0 a 3 elementos).
  for (int i = 0; i < 3; i++) cachedBotones[i] = BotonFicha();
  JsonArray botonesArr = doc["botones"].as<JsonArray>();
  int i = 0;
  for (JsonVariant v : botonesArr) {
    if (i >= 3) break;
    const char *nombre = v["nombre"] | (const char *)nullptr;
    const char *qr = v["qr_data"] | (const char *)nullptr;
    cachedBotones[i].nombre = (nombre != nullptr) ? String(nombre) : "";
    cachedBotones[i].fichas = v["fichas"] | 0;
    cachedBotones[i].monto = v["monto"] | 0.0;
    cachedBotones[i].qrData = (qr != nullptr) ? String(qr) : "";
    i++;
  }

  // "Pago acreditado" — detección por cambio de valor, no por contenido:
  // el primer poll después de bootear sólo establece la base (nunca
  // dispara el aviso, aunque last_payment_at ya venga con algo de una
  // venta vieja); recién un valor DISTINTO del que ya conocíamos dispara
  // pagoAcreditadoPendiente.
  const char *ultimoPago = doc["last_payment_at"] | (const char *)nullptr;
  String ultimoPagoStr = (ultimoPago != nullptr) ? String(ultimoPago) : "";
  if (!ultimoPagoInicializado) {
    cachedUltimoPagoAt = ultimoPagoStr;
    ultimoPagoInicializado = true;
  } else if (ultimoPagoStr.length() > 0 && ultimoPagoStr != cachedUltimoPagoAt) {
    cachedUltimoPagoAt = ultimoPagoStr;
    pagoAcreditadoPendiente = true;
  }
}

void resolverEstadoVisible() {
  if (WiFi.status() != WL_CONNECTED) {
    currentState = SHOW_OFFLINE;
    return;
  }
  if (pollStatus == "sin_codigo") {
    currentState = SHOW_SIN_CODIGO;
    return;
  }
  if (pollStatus == "no_encontrado") {
    currentState = SHOW_CODIGO_INVALIDO;
    return;
  }
  if (pollStatus != "ok") {
    return;
  }
  if (cachedIsCleaning) {
    currentState = SHOW_LIMPIANDO;
    return;
  }
  if (devicePaused) {
    currentState = SHOW_PAUSADA;
    return;
  }
  currentState = SHOW_MENU;
}

// ============================================================================
//                    SALUD DEL SISTEMA (heap / uptime / wifi)
// ============================================================================
void chequearSaludYReiniciarSiHaceFalta() {
  uint32_t freeHeap = ESP.getFreeHeap();

  if (freeHeap < HEAP_SAFETY_THRESHOLD) {
    logLine("!! Heap bajo (" + String(freeHeap) + " bytes libres). Reinicio preventivo.");
    delay(200);
    ESP.restart();
  }

  if (millis() - bootAt > RESTART_INTERVAL_MS) {
    logLine(">> Reinicio preventivo por uptime (" + String(RESTART_INTERVAL_MS / 3600000UL) + "h).");
    delay(200);
    ESP.restart();
  }

  if (WiFi.status() == WL_CONNECTED) {
    lastWifiOkAt = millis();
  } else if (millis() - lastWifiOkAt > WIFI_DOWN_RESTART_MS) {
    logLine("!! WiFi caido hace demasiado tiempo. Reinicio completo.");
    delay(200);
    ESP.restart();
  }
}

void configurarWatchdog(uint32_t timeoutS) {
#if ESP_ARDUINO_VERSION >= ESP_ARDUINO_VERSION_VAL(3, 0, 0)
  esp_task_wdt_config_t twdt_config = {
    .timeout_ms = timeoutS * 1000,
    .idle_core_mask = 0,
    .trigger_panic = true,
  };
  esp_task_wdt_reconfigure(&twdt_config);
#else
  esp_task_wdt_init(timeoutS, true);
#endif
}

// ============================================================================
//    PORTAL DE CONFIGURACION (WiFi + campo extra de codigo de emparejamiento)
// ============================================================================
void abrirPortalDeConfiguracion() {
  currentState = SHOW_CONFIG_PORTAL;
  previousState = SHOW_BOOT;
  dibujarPantallaConfigPortal();

  WiFi.disconnect(true, true);
  delay(100);
  WiFi.mode(WIFI_OFF);
  delay(200);
  WiFi.mode(WIFI_STA);
  delay(100);

  String codigoPrevio = leerCodigoEmparejamiento();
  char codigoPrevioBuf[17];
  codigoPrevio.toCharArray(codigoPrevioBuf, sizeof(codigoPrevioBuf));

  WiFiManagerParameter paramCodigo(
    "pair_code",
    "Codigo de emparejamiento (panel NexoQR)",
    codigoPrevioBuf,
    16
  );
  wm.addParameter(&paramCodigo);

  configurarWatchdog(WDT_TIMEOUT_PORTAL_S);
  wm.setConfigPortalBlocking(false);
  wm.setConfigPortalTimeout(0);
  // OJO: "NexoQR_Garra", DISTINTO del "NexoQR_Display" que usa la
  // pantalla de cafetera — a propósito, para poder distinguir a simple
  // vista qué tipo de pantalla está en modo configuración cuando hay
  // varias placas en el banco al mismo tiempo. NUNCA "QRcade_Config":
  // ese nombre es del portal de la placa que COBRA (qrcade_v2.ino, no
  // se toca), no tiene nada que ver con esta pantalla.
  wm.startConfigPortal("NexoQR_Garra");
  configurarWatchdog(WDT_TIMEOUT_S);

  const unsigned long TIMEOUT_SIN_CONFIGURAR_MS = 180000; // 3 min
  unsigned long inicioPortal = millis();

  while (WiFi.status() != WL_CONNECTED) {
    esp_task_wdt_reset();
    wm.process();

    if (millis() - inicioPortal >= TIMEOUT_SIN_CONFIGURAR_MS) {
      logLine("!! Portal de configuracion: timeout sin que nadie configure. Reiniciando...");
      wm.stopConfigPortal();
      delay(300);
      ESP.restart();
    }

    if (WiFi.status() == WL_CONNECTED) break;
    delay(10);
  }

  logLine(">> Portal de configuracion: WiFi configurado con exito.");
  guardarCredencialesWifi(wm.getWiFiSSID(), wm.getWiFiPass());

  String codigoNuevo = String(paramCodigo.getValue());
  codigoNuevo.trim();
  codigoNuevo.toUpperCase();
  if (codigoNuevo.length() > 0) {
    guardarCodigoEmparejamiento(codigoNuevo);
    pairingCode = codigoNuevo;
    logLine(">> Codigo de emparejamiento guardado: " + codigoNuevo);
  } else {
    logLine("!! Portal cerrado sin codigo de emparejamiento cargado.");
  }
}

bool botonConfigMantenidoAlBoot() {
  pinMode(CONFIG_BUTTON_PIN, INPUT_PULLUP);
  if (digitalRead(CONFIG_BUTTON_PIN) != LOW) return false;

  unsigned long t0 = millis();
  while (digitalRead(CONFIG_BUTTON_PIN) == LOW) {
    if (millis() - t0 >= CONFIG_BUTTON_HOLD_MS) return true;
    delay(20);
  }
  return false;
}

// ============================================================================
//                              SETUP
// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(200);

#if ESP_ARDUINO_VERSION >= ESP_ARDUINO_VERSION_VAL(3, 0, 0)
  esp_task_wdt_config_t twdt_config = {
    .timeout_ms = WDT_TIMEOUT_S * 1000,
    .idle_core_mask = 0,
    .trigger_panic = true,
  };
  esp_err_t wdtInitErr = esp_task_wdt_init(&twdt_config);
  if (wdtInitErr == ESP_ERR_INVALID_STATE) {
    esp_task_wdt_reconfigure(&twdt_config);
  }
#else
  esp_task_wdt_init(WDT_TIMEOUT_S, true);
#endif
  esp_task_wdt_add(NULL);

  gfx->begin();
  gfx->fillScreen(COLOR_SIDEBAR);
  gfx->flush();
  pinMode(LCD_BL, OUTPUT);
  digitalWrite(LCD_BL, HIGH);

  // Touch del menú — bus I2C propio, independiente del QSPI de la
  // pantalla. Si no hay hardware de touch (o está mal cableado), esto
  // no bloquea nada: leerToque() simplemente va a devolver siempre
  // false y los botones del menú quedan inertes (la pantalla sigue
  // mostrando el QR vigente igual, sólo que nadie puede cambiar de
  // botón sin el touch andando).
  Wire.begin(TOUCH_SDA, TOUCH_SCL);
  Wire.setClock(400000);

  // microSD (logo de Nexo) — NUEVO v1.1.0. Si no hay tarjeta, sdDisponible
  // queda false y el resto del firmware sigue andando exactamente igual
  // que v1.0.0 (badge/splash vectorial de siempre, nunca bloquea nada).
  sdDisponible = inicializarSD();
  if (sdDisponible) {
    logoNexoVersionCache = leerVersionDesdeSD("/LOGO2VER.TXT");
  }

  if (!mostrarLogoPantallaCompleta()) {
    dibujarPantallaBoot("Iniciando...");
  }

  WiFi.mode(WIFI_STA);
  delay(100);

  logLine("");
  logLine("========================================");
  logLine("NexoQR firmware (display garra) v" + String(FIRMWARE_VERSION));
  logLine("MAC: " + WiFi.macAddress());
  logLine("========================================");

  bool pedirPortal = botonConfigMantenidoAlBoot();
  if (pedirPortal) {
    logLine(">> Boton de configuracion detectado al arrancar.");
  }

  esp_task_wdt_reset();

  String ssidGuardado, passGuardado;
  bool hayCredenciales = leerCredencialesWifi(ssidGuardado, passGuardado);
  if (hayCredenciales) {
    logLine(">> Credenciales guardadas encontradas para SSID: " + ssidGuardado);
  } else {
    logLine(">> No hay credenciales guardadas en Preferences.");
  }

  if (pedirPortal || !hayCredenciales) {
    abrirPortalDeConfiguracion();
  } else {
    dibujarPantallaBoot("Conectando WiFi...");
    WiFi.begin(ssidGuardado.c_str(), passGuardado.c_str());

    unsigned long tConexion0 = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - tConexion0 < 20000) {
      delay(250);
      esp_task_wdt_reset();
    }

    if (WiFi.status() != WL_CONNECTED) {
      logLine("!! No conecto con credenciales guardadas. Abriendo portal...");
      abrirPortalDeConfiguracion();
    }
  }

  logLine(">> Conectado a WiFi. IP: " + WiFi.localIP().toString());

  pairingCode = leerCodigoEmparejamiento();
  if (pairingCode.length() == 0) {
    logLine("!! Sin codigo de emparejamiento guardado todavia.");
  } else {
    logLine(">> Codigo de emparejamiento: " + pairingCode);
  }

  bootAt = millis();
  lastWifiOkAt = millis();

  dibujarPantallaBoot("Sincronizando...");
  hacerPoll();
  resolverEstadoVisible();
  previousState = SHOW_BOOT;

  esp_task_wdt_reset();
}

// ============================================================================
//                               LOOP
// ============================================================================
void loop() {
  esp_task_wdt_reset();

  if (WiFi.status() != WL_CONNECTED) {
    if (currentState != SHOW_OFFLINE) {
      currentState = SHOW_OFFLINE;
    }
    static unsigned long lastReconnectTry = 0;
    if (millis() - lastReconnectTry > 10000) {
      lastReconnectTry = millis();
      logLine("!! WiFi desconectado, reintentando...");
      WiFi.reconnect();
    }
  } else {
    if (millis() - lastPollAt >= POLL_INTERVAL_MS) {
      lastPollAt = millis();
      hacerPoll();
      resolverEstadoVisible();
    }
  }

  static bool botonChequeado = false;
  static unsigned long botonDesde = 0;
  if (digitalRead(CONFIG_BUTTON_PIN) == LOW) {
    if (!botonChequeado) {
      botonChequeado = true;
      botonDesde = millis();
    } else if (millis() - botonDesde >= CONFIG_BUTTON_HOLD_MS) {
      botonChequeado = false;
      abrirPortalDeConfiguracion();
      previousState = SHOW_BOOT;
      lastPollAt = 0;
    }
  } else {
    botonChequeado = false;
  }

  // Touch del menú — detección de flanco (toque nuevo) con un pequeño
  // debounce, para no disparar manejarToque() en cada vuelta del loop
  // mientras el dedo sigue apoyado.
  {
    int touchX = 0, touchY = 0;
    bool hayToqueAhora = leerToque(touchX, touchY);
    bool toqueNuevo = hayToqueAhora && !touchTocadoAntes &&
                       (millis() - ultimoToqueRegistradoAt > DEBOUNCE_TOQUE_MS);
    touchTocadoAntes = hayToqueAhora;
    if (toqueNuevo) {
      ultimoToqueRegistradoAt = millis();
      manejarToque(touchX, touchY);
    }
  }

  actualizarPantalla();
  chequearSaludYReiniciarSiHaceFalta();

  if (Serial.available() > 0) {
    char key = Serial.read();
    if (key == 'h' || key == 'H') {
      Serial.println("Heap libre: " + String(ESP.getFreeHeap()) + " bytes");
      Serial.println("Polls OK: " + String(pollOkCount) + "  fallidos: " + String(pollFailCount));
      Serial.println("Uptime: " + String((millis() - bootAt) / 1000) + "s");
      Serial.println("Codigo: " + pairingCode);
      Serial.println("Botones configurados: " + String(menuBotonCount));
    } else if (key == 't' || key == 'T') {
      int tx = 0, ty = 0;
      bool ok = leerToque(tx, ty);
      Serial.println(ok ? ("Touch: x=" + String(tx) + " y=" + String(ty)) : "Touch: sin toque ahora mismo.");
    }
  }

  delay(10);
}
