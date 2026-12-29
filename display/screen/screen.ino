// Boomerang's bill screen: a Waveshare ESP32-S3 800x480 touch display. It shows exactly what the Pi sends over USB (send.py) and nothing else.
//   A piece: 'B' 'M'  x y w h (2 bytes each, little end first)  size (4)  crc32 of the data (4)  data: the pixels, RGB565, deflated.
//   The answer: 'K' it is on the screen, 'E' send it again. A piece with w = 0 is only a hello, answered with 'H'.
#include <Wire.h>
#include "esp_heap_caps.h"
#include "esp_lcd_panel_ops.h"
#include "esp_lcd_panel_rgb.h"
#include "esp_rom_crc.h"
#include "miniz.h"

static const int W = 800, H = 480, BAUD = 2000000;
static const size_t MOST = W * H * 2 + 4096;
static esp_lcd_panel_handle_t panel;
static uint8_t *packed, *px;
static tinfl_decompressor *inflater;

// The backlight, the panel's reset and the SD card's select sit behind a CH422G chip.
static bool power(uint8_t pins) {
  Wire.beginTransmission(0x24); Wire.write(0x01); bool a = Wire.endTransmission() == 0;    // its pins are outputs
  Wire.beginTransmission(0x38); Wire.write(pins); return Wire.endTransmission() == 0 && a;
}

static bool lit() {
  esp_lcd_rgb_panel_config_t c = {};
  c.clk_src = LCD_CLK_SRC_DEFAULT;
  c.timings.pclk_hz = 16000000; c.timings.h_res = W; c.timings.v_res = H;
  c.timings.hsync_front_porch = 40; c.timings.hsync_pulse_width = 48; c.timings.hsync_back_porch = 88;
  c.timings.vsync_front_porch = 13; c.timings.vsync_pulse_width = 3; c.timings.vsync_back_porch = 32;
  c.timings.flags.pclk_active_neg = 1;
  c.data_width = 16; c.bits_per_pixel = 16; c.num_fbs = 1; c.bounce_buffer_size_px = W * 20; c.dma_burst_size = 64;
  c.de_gpio_num = 5; c.vsync_gpio_num = 3; c.hsync_gpio_num = 46; c.pclk_gpio_num = 7; c.disp_gpio_num = -1;
  const int pins[16] = {14, 38, 18, 17, 10, 39, 0, 45, 48, 47, 21, 1, 2, 42, 41, 40};       // blue, green, red
  for (int i = 0; i < 16; i++) c.data_gpio_nums[i] = pins[i];
  c.flags.fb_in_psram = 1;
  return esp_lcd_new_rgb_panel(&c, &panel) == ESP_OK && esp_lcd_panel_reset(panel) == ESP_OK && esp_lcd_panel_init(panel) == ESP_OK;
}

// The panel asks for its next rows all the time. That work stays on core 0, so core 1 never misses a byte from the cable.
static volatile int done = 0;
static bool litOnCoreZero() {
  xTaskCreatePinnedToCore([](void *) { done = lit() ? 1 : 2; vTaskDelete(NULL); }, "panel", 8192, NULL, 5, NULL, 0);
  while (!done) delay(1);
  return done == 1;
}

static bool take(uint8_t *to, size_t n) {                                                    // false when the Pi stops halfway
  uint32_t since = millis();
  while (n) {
    size_t got = Serial.available() ? Serial.read(to, min(n, (size_t)Serial.available())) : 0;
    if (got) { to += got; n -= got; since = millis(); } else if (millis() - since > 400) return false; else delay(1);
  }
  return true;
}

void setup() {
  Serial.setRxBufferSize(32768); Serial.begin(BAUD); Serial.setRxFIFOFull(32);
  packed = (uint8_t *)heap_caps_malloc(MOST, MALLOC_CAP_SPIRAM); px = (uint8_t *)heap_caps_malloc(W * H * 2, MALLOC_CAP_SPIRAM);
  inflater = (tinfl_decompressor *)heap_caps_malloc(sizeof(tinfl_decompressor), MALLOC_CAP_INTERNAL);
  Wire.begin(8, 9, 400000);
  bool chip = power(0x1A); delay(20); power(0x1A & ~0x08); delay(20); chip = power(0x1A) && chip; delay(60);   // light still off, panel reset
  bool ok = packed && px && inflater && litOnCoreZero();
  if (ok) { uint16_t *p = (uint16_t *)px; for (int i = 0; i < W * H; i++) p[i] = 0xFD64; esp_lcd_panel_draw_bitmap(panel, 0, 0, W, H, px); delay(60); }
  chip = power(0x1E) && chip;                                                                // light on, over a full picture
  Serial.printf("\nBoomerang screen. panel %s, light %s\n", ok ? "ok" : "FAILED", chip ? "ok" : "FAILED");
}

void loop() {
  if (Serial.available() < 1) { delay(1); return; }
  if (Serial.read() != 'B') return;
  uint8_t m, h[16];
  if (!take(&m, 1) || m != 'M' || !take(h, 16)) return;
  uint16_t x = h[0] | h[1] << 8, y = h[2] | h[3] << 8, w = h[4] | h[5] << 8, t = h[6] | h[7] << 8;
  uint32_t n, sum; memcpy(&n, h + 8, 4); memcpy(&sum, h + 12, 4);
  if (!w) { Serial.write('H'); return; }
  if (x + w > W || y + t > H || !t || !n || n > MOST) { Serial.write('E'); return; }
  if (!take(packed, n) || esp_rom_crc32_le(0, packed, n) != sum) { while (Serial.available()) Serial.read(); Serial.write('E'); return; }
  size_t in = n, out = (size_t)w * t * 2, want = out;
  tinfl_init(inflater);
  tinfl_status s = tinfl_decompress(inflater, packed, &in, px, px, &out, TINFL_FLAG_PARSE_ZLIB_HEADER | TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF);
  if (s != TINFL_STATUS_DONE || out != want) { Serial.write('E'); return; }
  esp_lcd_panel_draw_bitmap(panel, x, y, x + w, y + t, px);
  Serial.write('K');
}
