// RoomDetailModal.vue, ProductionStats.vue and RoomCrew.vue share the same scene and footer.
import controls, { tokens as controlTokens, text, glyph, rule } from './controls.mjs'

export const tokens = [...controlTokens, 'caps', 'danger', 'room-display', 'room-steel', 'room-signal', 'water']
export const images = {
  'Generator background': new URL('../../frontend/public/assets/room-scenes/production/power-generator-t2-s6-flare-v3.webp', import.meta.url),
  'Mechanic A': new URL('../../docs/assets/dweller-rig/female-mechanic.png', import.meta.url),
  'Mechanic B': new URL('../../docs/assets/dweller-rig/male-mechanic.png', import.meta.url),
}
const bold = 'weight="bold"'
const bolt = (color = 'themePrimary') => glyph('Power', 'M10 0L0 12H7L5 20L16 7H9Z', color)
const close = glyph('Close', 'M0 0L12 12M12 0L0 12', 'gray300')
const title = (name) => text('Heading', name, 'gray50', 'Xl', bold)
const note = (name) => text('Source', name, 'gray400', 'Xs')
const states = [
  ['Healthy', 80, 'themePrimary', 'Above 50%'],
  ['Medium', 40, 'caps', 'Over 20% to 50%'],
  ['Low', 16, 'warning', 'Over 5% to 20%'],
  ['Critical', 4, 'danger', '0–5%'],
]
const meter = ([name, percent, color]) => `<Component name="Level=${name}" flex="row" w={246} h={32} gap={12} items="center">
  <Frame name="Track" flex="row" w={160} h={24} p={2} bg={ui.surfaceRaised} stroke={ui.gray600} rounded={12}>
    <Frame name="Available" w={${Math.round(156 * percent / 100)}} h={20} rounded={10} bg={ui.${color}}/>
  </Frame>
  ${text('Amount', percent + ' / 100', 'gray50', 'Sm', bold)}
</Component>`
const statuses = [
  ['Working','themePrimary','M0 5L4 9L12 0'],
  ['Idle','gray300','M2 0V10M8 0V10'],
  ['Training','water','M0 6L5 1L10 6M0 11L5 6L10 11'],
  ['Injured','warning','M0 5H10M5 0V10'],
]
const badge = ([label, color, path]) => `<Component name="Status=${label}" flex="row" w="hug" h={24} gap={6} px={8}
  items="center" rounded={ui.borderRadiusBase} bg={ui.surfaceSunken} stroke={ui.${color}}>
  ${glyph('Status icon',path,color)}${text('State',label,color,'Xs',bold)}
</Component>`

const meters = `<Frame name="Resource states" flex="row" w="fill" h="hug" justify="between">
  <ComponentSet name="Resource bar" flex="col" w="hug" h="hug" gap={24}>${states.map(meter).join('')}</ComponentSet>
  <Frame name="Thresholds" flex="col" w="hug" h="hug" gap={24}>${states.map(([name,,color,range]) =>
    `<Frame name="${name}" w="hug" h={32} flex="col" justify="center">
      ${text('Level', name, color === 'danger' ? 'gray50' : color, 'Sm',bold)}${note(range)}
    </Frame>`).join('')}</Frame>
</Frame>`

const tabs = (crew, count) => `<Frame name="Tabs" flex="row" w="fill" h={36} bg={ui.surfaceRaised} p={4} rounded={6}>
  ${['Work', 'Crew ' + count + '/4'].map((label, i) => {
    const active = i === Number(crew)
    return `<Frame name="${label}" w="fill" h="fill" flex="row" justify="center" items="center" rounded={4} ${active ? 'bg={ui.surfaceSunken}' : ''}>
      ${text('Tab',label,active ? 'themePrimary' : 'gray300','Sm',bold)}
    </Frame>`
  }).join('')}
</Frame>`

const row = (name, strength) => `<Frame name="Worker" flex="row" w="fill" h={52} gap={12} items="center">
  <Frame name="Identity" flex="col" w="fill" h="hug" gap={4}>
    ${text('Name',name,'gray50','Sm',bold + ' w="fill" lineHeight={16}')}${note('Strength ' + strength)}
  </Frame>
  <Instance name="Duty" of="Dweller status" Status="Working"/>
  <Frame name="Remove" flex="row" w={28} h={28} items="center" justify="center">
    ${glyph('Remove worker', 'M0 8H14','warning')}</Frame>
</Frame>`
function view(state) {
  const crew = state === 'Crew'
  const empty = state === 'Empty'
  const count = empty ? 0 : 2
  return `<Component name="View=${state}" flex="col" w={326} h={176} gap={12}>
    ${tabs(crew,count)}
    ${crew ? `<Frame name="Crew list" w="fill" h="hug" flex="col" gap={8}>
      ${row('Alexandra Montgomery-Rivera', 8)}${rule}${row('Noah Price', 6)}
    </Frame>` : `<Frame name="Production" w="fill" h="hug" flex="col" gap={8} p={12} rounded={6} bg={ui.surfaceSunken} stroke={ui.roomSteel}>
      <Frame name="Output" flex="row" w="fill" h={24} items="center" justify="between">
        ${text('Resource','POWER','themePrimary','Sm',bold)}${text('Rate',empty ? '0 /min' : '12 /min','themePrimary','Xl',bold)}
      </Frame>
      <Frame name="Progress" flex="row" w="fill" h={8} rounded={4} bg={ui.surfaceRaised}>
        ${empty ? '' : '<Frame name="Staffed" w="50%" h="fill" rounded={4} bg={ui.themePrimary}/>'}
      </Frame>
      <Frame name="Production facts" flex="row" w="fill" h={16} justify="between">
        ${text('Staffing',empty ? 'Staffing 0%' : 'Staffing 50%','gray300')}
        ${text('Ability',empty ? 'Strength 0' : 'Strength 14','gray300')}
      </Frame>
    </Frame>
    ${text('Tip',empty ? 'Nobody is here yet.' : '2 worker slots available.', 'gray300')}`}
  </Component>`
}

const panel = `<Component name="Room panel" w={358} h={612} flex="col" p={ui.spacing4} gap={ui.spacing3}
  bg={ui.surfaceSunken} stroke={ui.themeAccent} rounded={ui.borderRadiusXl}>
  <Frame name="Room header" flex="col" w="fill" h="hug" gap={8}>
    <Frame name="Heading" flex="row" w="fill" h={28} items="center" justify="between">
      <Frame name="Title" w="hug" h="hug" flex="row" gap={12} items="center">
        ${bolt()}${text('Room name','Power Generator','themePrimary','Xl',bold)}
      </Frame>
      ${close}
    </Frame>
    ${text('Facts','','gray300','Sm','text={property("Facts","Tier 2  ·  Crew 0 / 4  ·  2× merged")}')}
    ${text('Skill','Strength improves output','gray400','Xs')}
  </Frame>
  <Frame name="Scene" flex="row" w="fill" h={200} justify="center" bg={ui.roomDisplay} rounded={6} clip>
    <Frame name="Generator background" w="fill" maxW={400} h={200} flex="row" justify="center" items="end" pb={24} gap={60}>
      <Frame name="Mechanic A" w={48} h={96} visible={property("Occupied",false)}/>
      <Frame name="Mechanic B" w={48} h={96} visible={property("Occupied",false)}/>
    </Frame>
  </Frame>
  <Instance name="Body" of="Room view" View="Empty" w="fill" exposed/>
  <Frame name="Flexible space" w="fill" h="fill"/>
  ${rule}
  <Frame name="Room actions" flex="row" w="fill" h={40} gap={8} items="center">
    <Instance name="Primary" of="Button" State="Default" Caption="Choose a worker" exposed/>
    <Instance name="Upgrade" of="Button" State="Ghost" w={102} Caption="Upgrade"/>
    <Frame name="Spacer" w="fill" h={1}/>
    <Frame name="More actions" flex="col" w={36} h={36} gap={3} items="center" justify="center" bg={ui.surfaceRaised} rounded={6}>
      ${'<Frame name="Dot" w={4} h={4} rounded={2} bg={ui.gray50}/>'.repeat(3)}
    </Frame>
  </Frame>
</Component>`

const card = (name,width,content) => `<Frame name="${name}" flex="col" w={${width}} h={740} p={24} gap={20} items="center" bg={ui.surface} rounded={12}>
  <Frame name="Label" flex="row" w="fill" h="hug">${title(name)}</Frame>
  ${rule}${content}
</Frame>`
const parts = `<Frame name="Room components" flex="row" w="hug" h="hug" gap={24}>
  ${card('04   Resource bars',570, `${meters}${rule}
    <Frame name="Status heading" w="fill" h="hug" flex="row">${title('05   Dweller status')}</Frame>
    <Frame name="Status guide" w="fill" h="hug" flex="row" gap={48} items="center">
      <ComponentSet name="Dweller status" w="hug" h="hug" flex="col" gap={24}>
        ${statuses.map(badge).join('')}
      </ComponentSet>
      <Frame name="Usage" w="hug" h="hug" flex="col" gap={24}>
        ${['Assigned to a room','Available for work','Improving a skill','Needs medical attention'].map(label =>
          `<Frame name="Meaning" flex="row" w="hug" h={24} items="center">${text('Description',label)}</Frame>`).join('')}
      </Frame>
    </Frame>`)}
  ${card('06   Work and crew',532,`<ComponentSet name="Room view" w="hug" h="hug" flex="col" gap={24}>
    ${['Empty','Work','Crew'].map(view).join('')}</ComponentSet>`)}
  ${card('07   Shared room panel',544,panel)}
</Frame>`

const icons = {
  Power: bolt,
  Food: color => glyph('Food', 'M0 0V6Q0 9 4 9T8 6V0M4 0V20M16 20V0Q11 2 11 11H16', color),
  Water: color => glyph('Water', 'M8 0Q1 9 1 13A7 7 0 0 0 15 13Q15 9 8 0ZM5 13Q5 16 8 16', color),
}

function resource(name, level) {
  const color = states.find(([state]) => state === level)[2]
  return `<Frame name="${name}" flex="row" w="hug" h={32} gap={12} items="center">
    ${icons[name](color)}
    <Instance name="${name} meter" of="Resource bar" Level="${level}"/>
  </Frame>`
}

function viewport(mobile, occupied) {
  const level = occupied ? 'Healthy' : 'Low'
  const mode = occupied ? mobile ? 'Crew' : 'Work' : 'Empty'
  return `<Frame name="${mobile ? 'Mobile' : 'Desktop'}" w={${mobile ? 390 : 1280}} h={720} flex="col" gap={16}
    justify="center" items="center" bg={ui.surface} rounded={12}>
    <Frame name="Vault resources" w="hug" h="hug" flex="row" gap={16} items="center">
      ${mobile ? '' : text('Vault','VAULT 101','gray300','Sm',bold)}
      ${resource('Power', level)}
      ${mobile ? text('Reserve status',occupied ? 'Healthy' : 'Low',occupied ? 'themePrimary' : 'warning','Xs')
        : resource('Food','Medium') + resource('Water','Healthy')}
    </Frame>
    <Instance name="Generator" of="Room panel" w={${mobile ? 358 : 816}} Occupied={${occupied}}
      Facts="Tier 2  ·  Crew ${occupied ? 2 : 0} / 4  ·  2× merged" Body={{View:"${mode}"}}
      Primary={{Caption:"${occupied ? 'Rush Production' : 'Choose a worker'}"}}/>
  </Frame>`
}

const examples = (occupied) => `<Frame name="${occupied ? 'Staffed' : 'Empty'}" w="hug" h="hug" flex="col" gap={16}>
  <Frame name="Caption" w="fill" h="hug" flex="row" justify="between" items="center">
    ${title(occupied ? 'Staffed   /   Work' : 'Low power   /   Empty room')}
    ${text('Narrow view', occupied ? 'Crew   /   390 × 720' : 'Work   /   390 × 720')}
  </Frame>
  <Frame name="Viewports" w="hug" h="hug" flex="row" gap={24}>${viewport(false,occupied)}${viewport(true,occupied)}</Frame>
</Frame>`

export default `<Frame name="Fallout UI library" flex="col" w="hug" h="hug" bg={ui.surfaceCanvas}>
  ${controls}
  <Frame name="Room controls" w="hug" h="hug" flex="col" p={48} gap={32} bg={ui.surfaceCanvas}>
    <Frame name="Room heading" w="fill" h="hug" flex="row" justify="between" items="center">
      ${text('Library','Fallout / Room controls','gray50','3xl',bold)}
      ${text('Module','VAULT-TEC   /   PRODUCTION   /   02','themePrimary')}
    </Frame>
    ${parts}${examples(true)}${examples(false)}
  </Frame>
</Frame>`
