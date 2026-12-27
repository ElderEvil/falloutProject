// Interaction study for frontend/src/modules/profile/components/BugReporter.vue.
export const tokens = [
  'theme-primary',
  'surface-canvas',
  'surface-sunken',
  'surface-raised',
  'gray-50',
  'gray-300',
  'gray-400',
  'gray-600',
  'warning',
]
const mono = 'Liberation Mono'
const label = (name, value, size = 14, color = 'gray50', attrs = '') =>
  `<Text name="${name}" font="${mono}" size={${size}} lineHeight={${size + (size % 2 ? 3 : 4)}} color={ui.${color}} ${attrs}>${value}</Text>`
const icon = (name, path, color = 'themePrimary') =>
  `<Vector name="${name}" d="${path}" stroke={ui.${color}} strokeWidth={1.7} strokeCap="round" strokeJoin="round"/>`
const draft = 'When I open the Diner, the crew list is empty until I switch tabs.'

function state(title, width, { mobile = false, retry = false } = {}) {
  const accent = retry ? 'warning' : 'themePrimary'
  return `<Frame name="${title}" flex="col" w={${width}} h="hug" gap={16}>
    <Frame name="State" flex="row" w="fill" h="hug" justify="between" items="center">
      ${label('Scenario', title, 15, 'gray50', 'weight="bold"')}
      ${label('Dialog width', width + ' px', 13, 'gray400')}
    </Frame>
    <Frame name="Dialog" flex="col" w="fill" h="hug" bg={ui.surfaceSunken} stroke={ui.gray600} rounded={12}>
      <Frame name="Header" flex="row" w="fill" h={68} px={20} items="center" justify="between" bg={ui.surfaceRaised} roundedTL={12} roundedTR={12}>
        <Frame name="Heading" flex="row" w="hug" h="hug" items="center" gap={12}>
          ${icon('Bug', 'M7 4L4 1M13 4L16 1M4 9Q4 4 10 4Q16 4 16 9V14Q16 20 10 20Q4 20 4 14ZM4 9H16M10 13V20M0 7L4 10M16 10L20 7M0 13H4M16 13H20M0 20L4 16M16 16L20 20')}
          ${label('Title', 'Report a bug', 20, 'themePrimary', 'weight="bold"')}
        </Frame>
        ${icon('Close', 'M0 0L14 14M14 0L0 14', 'gray300')}
      </Frame>
      <Frame name="Form" flex="col" w="fill" h="hug" p={20} gap={16}>
        ${label('Instructions', 'Tell us what you did and what you expected. Leave out passwords and personal information.', 14, 'gray300', 'w="fill"')}
        <Frame name="Description" flex="col" gap={8} w="fill" h="hug">
          <Frame name="Field label" flex="row" w="fill" h="hug" justify="between" items="center">
            ${label('Label', 'What happened?', 15, 'gray50', 'weight="bold"')}
            ${label('Counter', (mobile ? 0 : draft.length) + ' / 4000', 12, 'gray400')}
          </Frame>
          <Frame name="Text area" flex="col" w="fill" h={104} p={12} rounded={6} bg={ui.surfaceCanvas} stroke={ui.gray600}>
            ${label('Description text', mobile ? 'I opened the vault, then…' : draft, 14, mobile ? 'gray400' : 'gray50', 'w="fill"')}
          </Frame>
        </Frame>
        <Frame name="Attachment" flex="row" items="center" w="fill" h={40} gap={12}>
          ${
            mobile
              ? label('Sign-in hint', 'Sign in to attach a screenshot.', 14, 'gray300')
              : `<Frame name="Upload" flex="row" w="hug" h="fill" items="center" gap={8} px={12} rounded={6} stroke={ui.gray600}>
            ${icon('Image', 'M0 0H18V16H0ZM0 12L5 7L9 11L12 8L18 14M12 4H13')}
            ${label('Upload label', 'Attach screenshot', 14, 'themePrimary')}</Frame>
            ${label('Clipboard hint', 'or paste an image', 13, 'gray300')}`
          }
        </Frame>
        <Frame name="Diagnostics" w="fill" h={24} flex="row" gap={8} items="center">
          ${icon('Expand', 'M0 0L5 5L0 10', 'gray300')}${label('Disclosure', 'Included diagnostics', 14, 'gray300')}
        </Frame>
        <Frame name="Feedback" flex="row" w="fill" h={20} bg={ui.surfaceSunken} items="center">
          ${retry ? label('Error', 'Could not send. Your draft is still here.', 14, 'warning') : ''}
        </Frame>
        <Frame name="Actions" w="fill" h={44} flex="row" justify="end" items="center" gap={24}>
          ${label('Cancel', 'Cancel', 14, 'gray300')}
          <Frame name="Submit" flex="row" h="fill" w={160} items="center" justify="center" gap={8} px={16} bg={ui.${mobile ? 'surfaceRaised' : accent}} rounded={6}>
            ${label('Submit label', retry ? 'Try again' : 'Send report', 15, mobile ? 'gray400' : 'surfaceSunken', 'weight="bold"')}
            ${icon('Send', 'M0 6H14M8 0L14 6L8 12', mobile ? 'gray400' : 'surfaceSunken')}
          </Frame>
        </Frame>
      </Frame>
    </Frame>
  </Frame>`
}

export default `<Frame name="Bug reporting" flex="row" w="hug" h="hug" p={36} gap={32} bg={ui.surfaceCanvas}>
  ${state('01 Ready to send', 512)}
  ${state('02 Connection lost', 512, { retry: true })}
  ${state('03 Signed out', 358, { mobile: true })}
</Frame>`
