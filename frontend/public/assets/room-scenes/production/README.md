# Production room art (soft-cartoon flare)

Generated Fallout Shelter room scenes for the Production category.

- **90** assets: 10 rooms × 3 tiers × 3 sizes
- Model: `gpt-image-2.6-flare`, quality `high`, WebP compression 90
- Frames: size 3 = 1024×1024 (1:1), size 6 = 1536×768 (2:1), size 9 = 1536×512 (3:1)
- **73 ready**, **17 pending bar repair**
- Style: smooth 2D Fallout Shelter cartoon, not a 3D restoration and not heavy outlines

## Pending bar repair

These assets are generated but still have a letterboxed top/bottom band. The repair pass stopped when the OpenAI account hit its credit limit; rerun the masked-outpaint step after credits are added.

- `science-lab-t2-s6-flare-v3` — top 94px / bottom 123px
- `science-lab-t2-s9-flare-v3` — top 86px / bottom 115px
- `science-lab-t3-s6-flare-v3` — top 107px / bottom 138px
- `science-lab-t3-s9-flare-v3` — top 74px / bottom 126px
- `radio-studio-t1-s3-flare-v3` — top 24px / bottom 227px
- `radio-studio-t2-s3-flare-v3` — top 17px / bottom 133px
- `radio-studio-t3-s6-flare-v3` — top 186px / bottom 214px
- `radio-studio-t3-s9-flare-v3` — top 88px / bottom 95px
- `nuclear-reactor-t1-s6-flare-v3` — top 90px / bottom 116px
- `nuclear-reactor-t1-s9-flare-v3` — top 86px / bottom 95px
- `nuclear-reactor-t2-s6-flare-v3` — top 101px / bottom 136px
- `nuclear-reactor-t2-s9-flare-v3` — top 103px / bottom 102px
- `nuclear-reactor-t3-s6-flare-v3` — top 105px / bottom 117px
- `nuclear-reactor-t3-s9-flare-v3` — top 86px / bottom 89px
- `garden-t2-s3-flare-v3` — top 147px / bottom 149px
- `water-purification-t3-s9-flare-v3` — top 7px / bottom 70px
- `nuka-cola-bottler-t2-s9-flare-v3` — top 87px / bottom 90px

## Integration

These files are not wired into the room UI yet. Integration needs a room/tier/size mapping and grid thumbnails; the existing Arena/Response pattern in `frontend/src/modules/rooms/models/roomScenes.ts` is the reference.

The prompt, source, dimensions, timing and usage for each asset are recorded in `manifest.json`.
