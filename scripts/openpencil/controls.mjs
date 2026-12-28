// Shared elements and static states from BugReporter.vue. The master dialog owns the layout.
export const tokens = [
  'theme-primary', 'theme-accent', 'surface-canvas', 'surface-sunken',
  'surface', 'surface-raised', 'gray-50', 'gray-300', 'gray-400', 'gray-600', 'gray-700',
  'warning', 'spacing-2', 'spacing-3', 'spacing-4', 'spacing-6', 'spacing-10',
  'font-size-xs', 'font-size-sm', 'font-size-xl', 'font-size-3xl',
  'border-radius-base', 'border-radius-md', 'border-radius-xl',
]

export const text = (name, value, color = 'gray300', size = 'Sm', attrs = '') =>
  `<Text name="${name}" font="Liberation Mono" size={ui.fontSize${size}} color={ui.${color}} ${attrs}>${value}</Text>`
export const glyph = (name, path, color = 'themePrimary') =>
  `<Vector name="${name}" d="${path}" stroke={ui.${color}} strokeWidth={1.7} strokeCap="round" strokeJoin="round"/>`
export const rule = '<Frame name="Divider" w="fill" h={1} bg={ui.gray700}/>'
const bug = glyph('Bug', 'M7 4L4 1M13 4L16 1M4 9Q4 4 10 4Q16 4 16 9V14Q16 20 10 20Q4 20 4 14ZM4 9H16M10 13V20M0 7L4 10M16 10L20 7M0 13H4M16 13H20M0 20L4 16M16 16L20 20')
const draft = 'I opened the Diner after assigning two cooks. Both names disappeared from the crew list until I switched tabs.'
const states = ['Default', 'Focus', 'Disabled', 'Error']

function button(state) {
  const quiet = ['Ghost', 'Outline'].includes(state)
  const color = quiet ? 'themePrimary' : state === 'Disabled' ? 'gray400' : 'surfaceSunken'
  const fill = { Error: 'warning', Disabled: 'surfaceRaised' }[state] ?? 'themePrimary'
  const border = state === 'Focus' ? 'stroke={ui.gray50} strokeWidth={3}' : state === 'Outline' ? 'stroke={ui.gray600}' : ''
  return `<Component name="State=${state}" w={160} h={ui.spacing10} flex="row" gap={ui.spacing2}
    items="center" justify="center" rounded={ui.borderRadiusMd} ${quiet ? '' : 'bg={ui.' + fill + '}'} ${border}>
    ${quiet ? '' : glyph('Send', 'M0 6H14M8 0L14 6L8 12', color)}
    ${text('Label', '', color, 'Sm', 'weight="bold" text={property("Caption", "Send report")}')}
  </Component>`
}

function field(state) {
  const stroke = { Focus: 'themePrimary', Error: 'warning' }[state] ?? 'gray600'
  return `<Component name="State=${state}" flex="col" w={310} h={88} p={ui.spacing3}
    bg={ui.${state === 'Disabled' ? 'surfaceRaised' : 'surfaceCanvas'}} stroke={ui.${stroke}}
    strokeWidth={${state === 'Focus' ? 2 : 1}} rounded={ui.borderRadiusBase}>
    ${text('Value', '', state === 'Disabled' ? 'gray400' : 'gray50', 'Sm',
      'w="fill" lineHeight={18} text={property("Value", "I opened the vault, then…")}')}
  </Component>`
}

function catalog(name, variants, render, gap) {
  return `<Frame name="${name} states" flex="row" w="fill" h="hug" items="center" justify="between">
    <Frame name="States" flex="col" h={400} w="hug" justify="between" py={${name === 'Button' ? 12 : 36}}>
      ${variants.map(s => text('State', s, s === 'Error' ? 'warning' : 'gray300')).join('')}
    </Frame>
    <ComponentSet name="${name}" flex="col" w="hug" h="hug" gap={${gap}}>
      ${variants.map(render).join('')}
    </ComponentSet>
  </Frame>`
}

const dialog = `<Component name="Report dialog" flex="col" w={358} h="hug" p={ui.spacing6} gap={ui.spacing4}
  rounded={ui.borderRadiusXl} bg={ui.surfaceSunken} stroke={ui.themeAccent}>
  <Frame name="Header" flex="row" w="fill" h={24} justify="between" items="center">
    <Frame name="Heading" flex="row" w="hug" h="hug" gap={ui.spacing2} items="center">
      ${bug}${text('Title', 'Report a bug', 'themePrimary', 'Xl', 'weight="bold"')}
    </Frame>
    ${glyph('Close', 'M0 0L12 12M12 0L0 12', 'gray300')}
  </Frame>
  <Frame name="Guidance" flex="col" w="fill" h={60}>
    ${text('Instructions', 'Describe what you did and what you expected. Leave out passwords and personal information.', 'gray300', 'Sm', 'w="fill" lineHeight={20}')}
  </Frame>
  <Frame name="Description" flex="col" w="fill" h="hug" gap={ui.spacing2}>
    <Frame name="Label" flex="row" w="fill" h={20} items="center" justify="between">
      ${text('Prompt', 'What happened?', 'themePrimary')}
      ${text('Count', '', 'gray400', 'Xs', 'text={property("Count", "0 / 4000")}')}
    </Frame>
    <Instance name="DescriptionField" of="Text area" State="Default" exposed w="fill" h={128}/>
  </Frame>
  <Frame name="Attachment" flex="row" w="fill" h={40} items="center" gap={ui.spacing2}>
    <Instance name="Attach" of="Button" State="Outline" Caption="Attach screenshot"/>
    ${text('Paste', 'or paste', 'gray400', 'Xs')}
  </Frame>
  <Frame name="Details" flex="row" w="fill" h={16} gap={ui.spacing2} items="center">
    ${glyph('Expand', 'M0 0L4 4L0 8', 'gray300')}${text('Diagnostics', 'Included diagnostics', 'gray300', 'Xs')}
  </Frame>
  <Frame name="Feedback" flex="col" w="fill" h={36}>
    ${text('Error', '', 'warning', 'Sm', 'w="fill" lineHeight={18} text={property("Message", " ")}')}
  </Frame>
  <Frame name="Actions" flex="row" w="fill" h={ui.spacing10} justify="end" gap={ui.spacing2}>
    <Instance name="Cancel" of="Button" State="Ghost" Caption="Cancel" w={88}/>
    <Instance name="Submit" of="Button" State="Disabled" exposed/>
  </Frame>
</Component>`

function section(number, name, source, width, content) {
  return `<Frame name="${name}" flex="col" w={${width}} h="fill" gap={ui.spacing6} p={ui.spacing6} bg={ui.surface} rounded={ui.borderRadiusXl}>
    <Frame name="Section title" flex="row" w="fill" h="hug" items="center" gap={ui.spacing3}>
      ${text('Index', number, 'themePrimary')}${text('Heading', name, 'gray50', 'Xl', 'weight="bold"')}
    </Frame>
    ${rule}
    <Frame name="Samples" flex="col" w="fill" h="fill" items="center" justify="center">${content}</Frame>
    ${text('Source', source, 'gray400','Xs')}
  </Frame>`
}

function screen(name, width, retry) {
  return `<Frame name="${name}" w={${width}} h={720} flex="col" items="center" justify="center" bg={ui.surface} rounded={ui.borderRadiusXl}>
    <Instance name="Dialog" of="Report dialog" w={${Math.min(width - 32, 512)}} Count="${draft.length} / 4000"
      Message="${retry ? 'Could not send. Your draft is still here.' : ' '}" DescriptionField={{State:"${retry ? 'Default' : 'Focus'}",Value:"${draft}"}}
      Submit={{State:"${retry ? 'Error' : 'Default'}",Caption:"${retry ? 'Try again' : 'Send report'}"}}/>
  </Frame>`
}

const swatches = [
  ['Primary', 'themePrimary'], ['Accent', 'themeAccent'], ['Warning', 'warning'],
  ['Text', 'gray50'], ['Secondary', 'gray300'], ['Muted', 'gray400'], ['Border', 'gray600'], ['Divider', 'gray700'],
  ['Raised', 'surfaceRaised'], ['Surface', 'surface'], ['Canvas', 'surfaceCanvas'], ['Sunken', 'surfaceSunken'],
].map(([name, color]) => `<Frame name="${color}" flex="col" w="fill" h="hug" gap={ui.spacing2}>
  <Frame name="Swatch" w="fill" h={32} rounded={ui.borderRadiusBase} bg={ui.${color}} stroke={ui.gray700}/>
  ${text('Role', name, 'gray300', 'Xs')}
</Frame>`).join('')

const heading = (name, note) => `<Frame name="${name}" flex="row" w="fill" h="hug" items="center" justify="between">
  ${text('Heading', name, 'gray50', 'Xl', 'weight="bold"')}${text('Note', note, 'gray400')}
</Frame>`

export default `<Frame name="Fallout controls" w="hug" h="hug" flex="col" p={48} gap={32} bg={ui.surfaceCanvas}>
  <Frame name="Masthead" flex="row" w="fill" h="hug" justify="between" items="center">
    <Frame name="Title" flex="row" w="hug" h="hug" gap={16} items="center">
      <Frame name="Terminal" flex="row" w={48} h={48} bg={ui.themePrimary} rounded={ui.borderRadiusMd} justify="center" items="center">
        ${glyph('Prompt','M0 0L8 8L0 16M12 16H24','surfaceSunken')}
      </Frame>
      ${text('Library', 'Fallout / Interface controls', 'gray50', '3xl', 'weight="bold"')}
    </Frame>
    ${text('Module', 'VAULT-TEC   /   SUPPORT   /   01', 'themePrimary')}
  </Frame>
  <Frame name="Palette" flex="row" w="fill" gap={ui.spacing3} h="hug">${swatches}</Frame>
  <Frame name="Library" w="hug" h={688} flex="row" gap={24}>
    ${section('01','Buttons','Button.vue   /   40 px',476,catalog('Button',[...states,'Outline','Ghost'],button,32))}
    ${section('02','Description','BugReporter.vue   /   textarea',600,catalog('Text area',states,field,16))}
    ${section('03','Report dialog','DialogContent.vue   /   BugReporter.vue',570,dialog)}
  </Frame>
  ${heading('Ready to send   /   1280 × 720','Connection lost   /   390 × 720')}
  <Frame name="Screens" w="hug" h="hug" flex="row" gap={24}>
    ${screen('Desktop',1280,false)}${screen('Mobile',390,true)}
  </Frame>
</Frame>`
