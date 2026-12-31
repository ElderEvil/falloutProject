// Radio card and control bar from RadioNewsWidget.vue and GameControlPanel.vue.
import { text, glyph, rule } from './controls.mjs'

export const tokens = [
  'theme-primary', 'surface-canvas', 'surface-sunken', 'surface', 'surface-raised',
  'gray-50', 'gray-300', 'gray-400', 'gray-600', 'gray-700', 'warning', 'danger',
  'spacing-2', 'spacing-3', 'spacing-6', 'font-size-xs', 'font-size-sm', 'font-size-xl',
  'border-radius-base', 'border-radius-md', 'border-radius-xl',
]
const bold = 'weight="bold"'
const paths = {
  Transcript: 'M0 0H14V14H0ZM3 4H11M3 7H11M3 10H8',
  Close: 'M0 0L12 12M12 0L0 12',
  Replay: 'M0 0V12M12 0L3 6L12 12Z',
  Volume: 'M0 4H3L8 0V12L3 8H0ZM11 3Q14 6 11 9',
  Play: 'M0 0L9 6L0 12Z',
  Pause: 'M1 0V12M7 0V12',
  Radio: 'M0 5H16V15H0ZM2 5L13 0M3 8H8M12 10H13',
  Shield: 'M6 0L12 2V7Q12 12 6 14Q0 12 0 7V2Z',
  Hammer: 'M0 14L8 6M5 3L8 0L14 6L11 9Z',
}
const tool = (name, active = false) =>
  `<Frame name="${name}" flex="row" w={32} h={32} items="center" justify="center" rounded={ui.borderRadiusMd} ${active ? 'bg={ui.surfaceSunken}' : ''}>${glyph('Icon', paths[name])}</Frame>`
const chip = (name, icon, border = 'gray600', color = 'themePrimary') =>
  `<Frame name="${name}" flex="row" w="hug" h={34} px={ui.spacing3} gap={ui.spacing2} items="center" rounded={ui.borderRadiusMd} stroke={ui.${border}}>
    ${icon ? glyph('Icon', paths[icon], color) : ''}${text('Label', name, color, 'Sm', bold)}
  </Frame>`

const script = 'Good evening, dwellers. The caravan rolled in with a cart full of shovels, and the Overseer asks everybody to stop feeding the radroaches.'
const player = (playing) => `<Frame name="Player" flex="row" w="fill" h={34} gap={ui.spacing2} items="center">
  ${chip(playing ? 'Pause' : 'Play', playing ? 'Pause' : 'Play')}${tool('Replay')}${tool('Volume')}
  <Frame name="Volume track" flex="row" w="fill" h={6} rounded={3} bg={ui.surfaceRaised}>
    <Frame name="Level" w={72} h={6} rounded={3} bg={ui.themePrimary}/>
  </Frame>
</Frame>`
const details = `<Frame name="Details" flex="col" w="fill" h="hug" gap={ui.spacing2}>
  ${rule}${text('Script', script, 'themePrimary', 'Xs', 'w="fill" lineHeight={18}')}
  ${text('Regenerate', 'Regenerate', 'themePrimary', 'Sm', bold)}
</Frame>`
const states = {
  New: { status: 'New · Thu, Dec 31', body: player(false) },
  'On air': { status: 'On air · Thu, Dec 31', body: player(true) },
  Transcript: { status: 'On air · Thu, Dec 31', body: player(true) + details, open: true },
  'Text only': { status: 'New · Thu, Dec 31', body: details, silent: true },
}
const card = ([name, { status, body, open, silent }]) => `<Component name="State=${name}" flex="col" w={318} h="hug" p={ui.spacing3} gap={ui.spacing2}
  rounded={ui.borderRadiusBase} bg={ui.surface} stroke={ui.themePrimary}>
  <Frame name="Header" flex="row" w="fill" h="hug" items="center">
    <Frame name="Heading" flex="col" w="fill" h="hug" gap={2}>
      ${text('Title', '', 'themePrimary', 'Sm', `${bold} text={property("Title", "Vault Radio Hour")}`)}
      ${text('Status', status, 'themePrimary', 'Xs')}
    </Frame>
    ${silent ? '' : tool('Transcript', open)}${tool('Close')}
  </Frame>
  ${body}
</Component>`

// The bar's right edge sets the card's right edge, so the card always sits above its button.
const bar = (phone) => `<Frame name="Control bar" flex="row" w="hug" h={52} px={${phone ? 8 : 16}} gap={ui.spacing2} items="center" rounded={ui.borderRadiusBase} bg={ui.surface} stroke={ui.gray600}>
  ${phone ? tool('Shield') : chip('STANDARD', 'Shield') + text('Clock', '1h 0m', 'themePrimary', 'Sm')}
  ${chip('Resume', 'Play', 'themePrimary')}${phone ? '' : chip('PAUSED', '', 'warning', 'warning')}${chip('BUILD', 'Hammer', 'themePrimary')}
  <Frame name="Radio button" flex="row" w={36} h={36} items="center" justify="center" rounded={18} stroke={ui.themePrimary}>${glyph('Icon', paths.Radio)}</Frame>
</Frame>`
const screen = (name, width, height, phone) => `<Frame name="${name}" flex="col" w={${width}} h={${height}} p={16} justify="end" items="center" bg={ui.surfaceCanvas} stroke={ui.gray700}>
  <Frame name="Dock" flex="col" w="hug" h="hug" items="end" gap={ui.spacing2}>
    <Instance name="Radio card" of="Radio card" State="New"/>
    ${bar(phone)}
  </Frame>
</Frame>`

export default `<Frame name="Vault radio" flex="row" w="hug" h="hug" p={36} gap={36} bg={ui.surfaceCanvas}>
  <Frame name="Card states" flex="col" w="hug" h="hug" gap={ui.spacing6}>
    ${text('Heading', 'Radio card', 'gray50', 'Xl', bold)}
    <ComponentSet name="Radio card" flex="col" w="hug" h="hug" gap={24}>${Object.entries(states).map(card).join('')}</ComponentSet>
  </Frame>
  <Frame name="Screens" flex="row" w="hug" h="hug" gap={36}>
    ${screen('Desktop', 760, 720, false)}${screen('Mobile', 390, 720, true)}
  </Frame>
</Frame>`
