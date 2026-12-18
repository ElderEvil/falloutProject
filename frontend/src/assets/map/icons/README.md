# Atlas pictograms

Each original 24-unit SVG uses dark ink and a continuous cream edge. Set the inline SVG’s color to tint only the accent. Color identifies the category. The marker overlay carries status and risk.

| Glyph                                            | Category color | Description                                            |
| ------------------------------------------------ | -------------- | ------------------------------------------------------ |
| [settlement](settlement.svg)                     | amber          | Raised water tank with a conical roof and splayed legs |
| [city](city.svg)                                 | amber          | Three stepped towers with tall window strips           |
| [metro](metro.svg)                               | parchment      | Dark tunnel mouth with rails spreading out below       |
| [vertical_refuge](vertical_refuge.svg)           | parchment      | Stacked lift levels descending to a point              |
| [gas_station](gas_station.svg)                   | green          | Pump island with a bent hose and raised nozzle         |
| [supermarket](supermarket.svg)                   | green          | Three stacked crates with diagonal bracing             |
| [factory](factory.svg)                           | green          | Sawtooth roof and a tall chimney                       |
| [power](power.svg)                               | green          | Electrical pylon with two crossarms                    |
| [military](military.svg)                         | red            | Tracked vehicle with a side-facing gun                 |
| [brotherhood_outpost](brotherhood_outpost.svg)   | red            | Crenellated watchtower with narrow lookout slots       |
| [exclusion_zone](exclusion_zone.svg)             | red            | Striped perimeter fence with outward prongs            |
| [wasteland_site](wasteland_site.svg)             | parchment      | Wind-torn pennant on a stone mound                     |
| [research](research.svg)                         | parchment      | Wide flask with a narrow neck                          |
| [vault_tec](vault_tec.svg)                       | parchment      | Low earth shelter with sealed double doors             |
| [observation_facility](observation_facility.svg) | parchment      | Receiver dish tilted toward its feed                   |
| [ruin](ruin.svg)                                 | parchment      | Jagged wall and a fallen fragment                      |
| [entertainment](entertainment.svg)               | parchment      | Stage curtains under a lit marquee                     |
| [landmark](landmark.svg)                         | parchment      | Stepped plinth and a single obelisk                    |
| [region](region.svg)                             | parchment      | Two overlapping ridgelines                             |
| [home_vault](home_vault.svg)                     | amber          | Peaked roof with a chimney and an open door            |
| [tent](tent.svg)                                 | parchment      | Canvas shelter with crossed poles                      |
| [rotor](rotor.svg)                               | parchment      | Four windmill sails on a tapered base                  |
| [span](span.svg)                                 | parchment      | Stone arch bridge with two raised posts                |
| [mast](mast.svg)                                 | parchment      | Radio mast with a signal on each side                  |
| [slab](slab.svg)                                 | parchment      | Pair of tilted stone slabs                             |
| [rubble](rubble.svg)                             | parchment      | Loose pile of angular stones                           |
| [cairn](cairn.svg)                               | parchment      | Three balanced stones                                  |
| [gate](gate.svg)                                 | red            | Striped toll arm on a single support                   |

## Bio-site names

For a known `wasteland_site`, normalize the canonical name with Unicode NFKC, lowercase it and split on runs of characters other than letters or digits. Discard empty tokens. Test whole words in the following priority order, regardless of their position in the name.

1. **bridge** → `span`
2. **relay** → `mast`
3. **mill** → `rotor`
4. **camp** → `tent`

“Camp Bridge” selects `span`. “Campbell” does not match **camp**. Without a match, join the tokens with single spaces and take the 32-bit FNV-1a hash of that string (offset basis `0x811c9dc5`, prime `0x01000193`, as unsigned) modulo 3. The fixed order is 0 → `cairn`, 1 → `slab`, 2 → `rubble`. Use the pennant when no usable name is available. Keep the original label, purpose, loot and risk. Never expose name-derived art on an undiscovered hint.
