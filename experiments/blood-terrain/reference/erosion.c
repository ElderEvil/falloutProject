// C twin of main.blood: same job format, same arithmetic. Only here as a speed reference.
// clang -O2 -march=x86-64-v3 -ffp-contract=off reference/erosion.c -lm -o build/erosion-c
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static uint32_t mt[624]; static uint64_t pos;
static uint32_t next32(void) {
    if (pos >= 624) {
        for (int i = 0; i < 624; i++) {
            uint32_t y = (mt[i] & 0x80000000u) | (mt[(i + 1) % 624] & 0x7fffffffu);
            mt[i] = mt[(i + 397) % 624] ^ (y >> 1) ^ ((y & 1) ? 0x9908b0dfu : 0);
        }
        pos = 0;
    }
    uint32_t y = mt[pos++];
    y ^= y >> 11; y ^= (y << 7) & 0x9d2c5680u; y ^= (y << 15) & 0xefc60000u; return y ^ (y >> 18);
}
static double rnd(void) { double a = next32() >> 5, b = next32() >> 6; return (a * 67108864.0 + b) * (1.0 / 9007199254740992.0); }
static double py_hypot(double x, double y) {
    double ax = fabs(x), ay = fabs(y), top = ax > ay ? ax : ay, scale;
    if (top < 1e-290) return 0;
    uint64_t b; memcpy(&b, &top, 8); b = (2045 - ((b >> 52) & 2047)) << 52; memcpy(&scale, &b, 8);
    double sx = ax * scale, sy = ay * scale, p1 = sx * sx, s1 = 1.0 + p1, p2 = sy * sy, s2 = s1 + p2;
    double f1 = fma(sx, sx, -p1) + fma(sy, sy, -p2), f2 = ((1.0 - s1) + p1) + ((s1 - s2) + p2);
    double h = sqrt(s2 - 1.0 + (f1 + f2)), p3 = -h * h, s3 = s2 + p3;
    f1 += fma(-h, h, -p3); f2 += (s2 - s3) + p3;
    return (h + (s3 - 1.0 + (f1 + f2)) / (2.0 * h)) / scale;
}
typedef struct { int64_t ox, oy; double w; } Stamp;
static void rd(void *p, size_t n) { if (fread(p, 8, n, stdin) != n) exit(2); }
int main(void) {
    uint64_t c[4], s[625], nb; double k[6];
    rd(c, 4); rd(k, 6); rd(s, 625); rd(&nb, 1);
    for (int i = 0; i < 624; i++) mt[i] = (uint32_t)s[i];
    pos = s[624];
    Stamp *br = malloc(nb * sizeof *br); rd(br, nb * 3);
    uint64_t w = c[0], ht = c[1], n = w * ht; double *h = malloc(n * 8); rd(h, n);
    double mx = w - 2.0, my = ht - 2.0, inertia = k[0];
    for (uint64_t d = 0; d < c[2]; d++) {
        double px = 1.0 + (mx - 1.0) * rnd(), py = 1.0 + (my - 1.0) * rnd(), dx = 0, dy = 0, speed = 1, water = 1, sed = 0;
        for (uint64_t st = 0; st < c[3]; st++) {
            uint64_t ix = px, iy = py; double fx = px - ix, fy = py - iy; uint64_t i = iy * w + ix;
            double h00 = h[i], h10 = h[i + 1], h01 = h[i + w], h11 = h[i + w + 1];
            double gx = (h10 - h00) * (1.0 - fy) + (h11 - h01) * fy, gy = (h01 - h00) * (1.0 - fx) + (h11 - h10) * fx;
            dx = dx * inertia - gx * (1.0 - inertia); dy = dy * inertia - gy * (1.0 - inertia);
            double len = py_hypot(dx, dy);
            if (len < 1e-12) { double a = rnd() * 6.283185307179586; dx = cos(a); dy = sin(a); } else { dx /= len; dy /= len; }
            double nx = px + dx, ny = py + dy;
            if (nx < 1.0 || nx >= mx || ny < 1.0 || ny >= my) break;
            uint64_t jx = nx, jy = ny, j = jy * w + jx; double gfx = nx - jx, gfy = ny - jy;
            double oldh = h00 * (1.0 - fx) * (1.0 - fy) + h10 * fx * (1.0 - fy) + h01 * (1.0 - fx) * fy + h11 * fx * fy;
            double newh = h[j] * (1.0 - gfx) * (1.0 - gfy) + h[j + 1] * gfx * (1.0 - gfy) + h[j + w] * (1.0 - gfx) * gfy + h[j + w + 1] * gfx * gfy;
            double delta = newh - oldh, cap = -delta * speed * water * k[1];
            if (cap < 0.0001) cap = 0.0001;
            if (sed > cap || delta > 0.0) {
                double dep = delta > 0.0 ? (sed < delta ? sed : delta) : (sed - cap) * k[3];
                sed -= dep;
                h[i] += dep * (1.0 - fx) * (1.0 - fy); h[i + 1] += dep * fx * (1.0 - fy);
                h[i + w] += dep * (1.0 - fx) * fy; h[i + w + 1] += dep * fx * fy;
            } else {
                double er = (cap - sed) * k[2]; if (-delta < er) er = -delta;
                if (er > 0.0) {
                    double act = 0;
                    for (uint64_t b = 0; b < nb; b++) {
                        int64_t bx = (int64_t)ix + br[b].ox, by = (int64_t)iy + br[b].oy;
                        if (bx < 0 || bx >= (int64_t)w || by < 0 || by >= (int64_t)ht) continue;
                        int64_t q = by * (int64_t)w + bx; double take = h[q] - 0.02, part = er * br[b].w;
                        if (part < take) take = part;
                        if (take > 0.0) { h[q] -= take; act += take; }
                    }
                    sed += act;
                }
            }
            double en = speed * speed - delta * k[5]; speed = sqrt(en > 0.0 ? en : 0.0); water *= 1.0 - k[4]; px = nx; py = ny;
        }
    }
    for (uint64_t i = 0; i < n; i++) { double v = h[i] > 0.02 ? h[i] : 0.02; h[i] = v < 0.99 ? v : 0.99; }
    return fwrite(h, 8, n, stdout) != n;
}
