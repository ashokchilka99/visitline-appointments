import { watchQueue } from './client.js'

const byId = (id) => document.getElementById(id)
const stage = byId('call-stage')
const stageTitle = byId('stage-title')
const stageState = byId('stage-state')
const patientName = byId('stage-patient')
const instruction = byId('stage-instruction')
const waitingCount = byId('waiting-count')
const latestDetails = byId('latest-details')
const latestEmpty = byId('latest-empty')
const latestNumber = byId('latest-number')
const latestStatus = byId('latest-status')
const latestTime = byId('latest-time')
const connectionIndicator = byId('connection')
const connectionLabel = byId('connection-label')
const announcement = byId('call-announcement')
const soundToggle = byId('sound-toggle')
const voiceToggle = byId('voice-toggle')
const clockTime = byId('clock-time')
const clockDate = byId('clock-date')

const statusLabels = { waiting: 'Waiting', called: 'Called', completed: 'Completed' }
const connectionLabels = { connecting: 'Connecting', online: 'Live updates', offline: 'Updates paused' }
const shortTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const shortDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const countFormat = new Intl.NumberFormat()

let connection = 'connecting'
let activeCall = null
let lastVersion = null
let lastCallSequence = null
let chimeEnabled = false
let voiceEnabled = false
let audioContext

function updateClock() {
  const now = new Date()
  clockTime.textContent = shortTime.format(now)
  clockTime.dateTime = now.toTimeString().slice(0, 5)
  clockDate.textContent = shortDate.format(now)
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
  clockDate.dateTime = date.map((part) => String(part).padStart(2, '0')).join('-')
}

function updateInstruction() {
  if (connection === 'offline') {
    instruction.textContent = 'Live updates are paused. Please confirm with the front desk.'
  } else if (lastVersion === null) {
    instruction.textContent = 'Connecting to the clinic queue.'
  } else if (activeCall) {
    instruction.textContent = 'Please come to the front desk.'
  } else {
    instruction.textContent = 'Keep your appointment number handy. It will appear here when staff are ready for you.'
  }
}

function renderConnection(state) {
  connection = state
  connectionIndicator.dataset.mode = state
  connectionLabel.textContent = connectionLabels[state]
  if (lastVersion === null) {
    stageTitle.textContent = state === 'offline' ? 'Waiting for connection' : 'Preparing display'
  }
  updateInstruction()
}

function renderLatest(appointment) {
  latestDetails.hidden = !appointment
  latestEmpty.hidden = Boolean(appointment)
  if (!appointment) {
    latestEmpty.textContent = 'No appointment activity yet.'
    return
  }

  latestNumber.textContent = appointment.number
  latestStatus.textContent = statusLabels[appointment.status]
  latestStatus.dataset.status = appointment.status

  const timestamp = appointment.updatedAt || appointment.completedAt || appointment.calledAt || appointment.createdAt
  const time = new Date(timestamp)
  latestTime.hidden = !timestamp || !Number.isFinite(time.getTime())
  if (!latestTime.hidden) {
    latestTime.dateTime = time.toISOString()
    latestTime.textContent = time.toDateString() === new Date().toDateString()
      ? shortTime.format(time)
      : `${shortDate.format(time)} · ${shortTime.format(time)}`
  }
}

function renderState(snapshot) {
  if (!snapshot || snapshot.version === lastVersion) return

  const previousSequence = lastCallSequence
  lastCallSequence = snapshot.lastCallSequence
  lastVersion = snapshot.version
  activeCall = snapshot.active

  stage.dataset.state = activeCall ? 'called' : 'waiting'
  stageState.textContent = activeCall ? 'Now calling' : 'Waiting room'
  stageTitle.textContent = activeCall ? activeCall.number : 'Please take a seat'
  patientName.hidden = !activeCall
  patientName.textContent = activeCall ? activeCall.name : ''
  waitingCount.textContent = countFormat.format(snapshot.waitingCount)
  renderLatest(snapshot.latest)
  updateInstruction()

  if (activeCall && previousSequence !== null && lastCallSequence > previousSequence) {
    announceCall(activeCall, lastCallSequence)
  }
}

function updateOption(button, enabled) {
  button.setAttribute('aria-pressed', String(enabled))
  button.querySelector('.option-state').textContent = enabled ? 'On' : 'Off'
}

function playChime() {
  if (audioContext?.state !== 'running') return
  const start = audioContext.currentTime + .02
  for (const [frequency, delay] of [[659.25, 0], [880, .13]]) {
    const tone = audioContext.createOscillator()
    const envelope = audioContext.createGain()
    const onset = start + delay
    tone.type = 'sine'
    tone.frequency.value = frequency
    envelope.gain.setValueAtTime(0, onset)
    envelope.gain.linearRampToValueAtTime(.115, onset + .026)
    envelope.gain.exponentialRampToValueAtTime(.001, onset + .28)
    tone.connect(envelope)
    envelope.connect(audioContext.destination)
    tone.start(onset)
    tone.stop(onset + .29)
  }
}

function speak(message) {
  const phrase = new SpeechSynthesisUtterance(message)
  phrase.lang = 'en'
  phrase.rate = .9
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(phrase)
}

function announceCall(appointment, sequence) {
  announcement.textContent = `Now calling appointment ${appointment.number}, ${appointment.name}. Please come to the front desk.`
  if (chimeEnabled) playChime()
  if (!voiceEnabled) return
  const appointmentNumber = Array.from(String(appointment.number).replace(/[^a-zA-Z0-9]/g, '')).join(' ')
  window.setTimeout(() => {
    if (voiceEnabled && activeCall && lastCallSequence === sequence) {
      speak(`Appointment ${appointmentNumber}. Please come to the front desk.`)
    }
  }, chimeEnabled ? 420 : 0)
}

const AudioEngine = window.AudioContext || window.webkitAudioContext
if (!AudioEngine) {
  soundToggle.disabled = true
  soundToggle.title = 'This browser does not support the notification chime'
}
if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
  voiceToggle.disabled = true
  voiceToggle.title = 'This browser does not support spoken announcements'
}

soundToggle.addEventListener('click', async () => {
  if (chimeEnabled) {
    chimeEnabled = false
    updateOption(soundToggle, false)
    return
  }

  soundToggle.disabled = true
  try {
    audioContext ||= new AudioEngine()
    await audioContext.resume()
    chimeEnabled = audioContext.state === 'running'
    updateOption(soundToggle, chimeEnabled)
    if (chimeEnabled) playChime()
  } catch {
    announcement.textContent = 'The notification chime could not start.'
  } finally {
    soundToggle.disabled = false
  }
})

voiceToggle.addEventListener('click', () => {
  voiceEnabled = !voiceEnabled
  updateOption(voiceToggle, voiceEnabled)
  if (voiceEnabled) speak('Spoken appointment numbers are on.')
  else window.speechSynthesis.cancel()
})

updateClock()
const clockInterval = window.setInterval(updateClock, 15_000)
const stopWatching = watchQueue('display', { state: renderState, status: renderConnection })
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return
  window.clearInterval(clockInterval)
  stopWatching()
})
