// Copy into the Apps Script project bound to a Google Form.
// Configure Script Properties and run installFixtonTriggers once.
function installFixtonTriggers() {
  const form = FormApp.getActiveForm()
  const config = fixtonConfig_()
  assertVerifiedForm_(form)
  tokenItem_(form, config.itemId)
  const properties = PropertiesService.getScriptProperties()
  const verifiedSince = properties.getProperty('FIXTON_VERIFIED_SINCE')
  if (!verifiedSince) {
    const time = Date.now()
    properties.setProperty('FIXTON_VERIFIED_SINCE', String(time))
    properties.setProperty('FIXTON_RETRY_CURSOR', JSON.stringify({ time, id: '' }))
  }
  const handlers = new Set(ScriptApp.getProjectTriggers().map(trigger => trigger.getHandlerFunction()))
  if (!handlers.has('onFixtonFormSubmit')) {
    ScriptApp.newTrigger('onFixtonFormSubmit').forForm(form).onFormSubmit().create()
  }
  if (!handlers.has('recoverFixtonFormResponses')) {
    ScriptApp.newTrigger('recoverFixtonFormResponses').timeBased().everyMinutes(5).create()
  }
}

function printFixtonFormSetup() {
  const form = FormApp.getActiveForm()
  assertVerifiedForm_(form)
  const item = tokenItem_(form, PropertiesService.getScriptProperties().getProperty('FIXTON_TOKEN_ITEM_ID'))
  const marker = 'FIXTON_PREFILL_PROBE'
  const url = form.createResponse().withItemResponse(item.createResponse(marker)).toPrefilledUrl()
  const entry = url.match(/[?&]entry\.([0-9]+)=FIXTON_PREFILL_PROBE(?:&|$)/)
  if (!entry) throw new Error('Could not find the token entry ID in the prefilled URL.')
  console.log(JSON.stringify({
    formId: form.getId(), respondentUrl: form.getPublishedUrl().split('?')[0],
    tokenEntryId: entry[1], reviewUrl: form.getEditUrl().split('#')[0] + '#responses'
  }))
}

function listFixtonTextItems() {
  FormApp.getActiveForm().getItems(FormApp.ItemType.TEXT)
    .forEach(item => console.log(item.getId() + ' ' + item.getTitle()))
}

function onFixtonFormSubmit(event) {
  if (!event || !event.source || !event.response) throw new Error('Use the installable Forms submit trigger.')
  const config = fixtonConfig_()
  assertVerifiedForm_(event.source)
  deliverFixtonResponse_(event.source, event.response, config)
}

function recoverFixtonFormResponses() {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(1000)) return
  try {
    const form = FormApp.getActiveForm()
    const config = fixtonConfig_()
    const properties = PropertiesService.getScriptProperties()
    const rawCursor = properties.getProperty('FIXTON_RETRY_CURSOR')
    if (!rawCursor) throw new Error('Run installFixtonTriggers before recovery.')
    const cursor = JSON.parse(rawCursor)
    assertVerifiedForm_(form)
    const responses = form.getResponses(new Date(cursor.time - 1))
      .map(response => ({ response, time: response.getTimestamp().getTime(), id: response.getId() }))
      .filter(item => item.id && (item.time > cursor.time || (item.time === cursor.time && item.id > cursor.id)))
      .sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, 25)
    const stopAt = Date.now() + 120000
    for (const item of responses) {
      if (Date.now() >= stopAt) break
      // A transient failure throws before advancing the durable checkpoint.
      deliverFixtonResponse_(form, item.response, config)
      properties.setProperty('FIXTON_RETRY_CURSOR', JSON.stringify({ time: item.time, id: item.id }))
    }
  } finally {
    lock.releaseLock()
  }
}

// Set FIXTON_REPLAY_RESPONSE_ID to a Google response ID, then run this manually.
function replayFixtonFormResponse() {
  const form = FormApp.getActiveForm()
  const id = PropertiesService.getScriptProperties().getProperty('FIXTON_REPLAY_RESPONSE_ID')
  if (!id) throw new Error('Set FIXTON_REPLAY_RESPONSE_ID first.')
  assertVerifiedForm_(form)
  const response = form.getResponse(id)
  if (!response) throw new Error('Google Form response not found.')
  deliverFixtonResponse_(form, response, fixtonConfig_())
}

function fixtonConfig_() {
  const properties = PropertiesService.getScriptProperties()
  const endpoint = properties.getProperty('FIXTON_WEBHOOK_URL')
  const secret = properties.getProperty('FIXTON_WEBHOOK_SECRET')
  const itemId = properties.getProperty('FIXTON_TOKEN_ITEM_ID')
  if (!endpoint || !/^https:\/\/[^\s]+\/functions\/v1\/google-form-submission$/.test(endpoint)
    || !secret || secret.length < 32 || !itemId || !/^[0-9]+$/.test(itemId)) {
    throw new Error('Configure FIXTON_WEBHOOK_URL, FIXTON_WEBHOOK_SECRET and FIXTON_TOKEN_ITEM_ID.')
  }
  return { endpoint, secret, itemId }
}

function tokenItem_(form, id) {
  if (!id || !/^[0-9]+$/.test(id)) throw new Error('Set FIXTON_TOKEN_ITEM_ID to the token short-answer item ID.')
  const item = form.getItemById(Number(id))
  if (!item || item.getType() !== FormApp.ItemType.TEXT || !item.asTextItem().isRequired()) {
    throw new Error('Configure a required short-answer token question.')
  }
  return item.asTextItem()
}

function assertVerifiedForm_(form) {
  const response = UrlFetchApp.fetch('https://forms.googleapis.com/v1/forms/' + encodeURIComponent(form.getId()) + '?fields=settings(emailCollectionType)', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  })
  if (response.getResponseCode() !== 200) throw new Error('Could not verify Form settings. Check Forms API access and OAuth permissions.')
  if (JSON.parse(response.getContentText()).settings?.emailCollectionType !== 'VERIFIED') {
    PropertiesService.getScriptProperties().deleteProperty('FIXTON_VERIFIED_SINCE')
    throw new Error('Enable Google Forms verified email collection and rerun installFixtonTriggers.')
  }
}

function deliverFixtonResponse_(form, response, config) {
  const token = String(response.getResponseForItem(tokenItem_(form, config.itemId))?.getResponse() || '').trim()
  const email = String(response.getRespondentEmail() || '').trim()
  const responseId = response.getId()
  const verifiedSince = Number(PropertiesService.getScriptProperties().getProperty('FIXTON_VERIFIED_SINCE'))
  if (!verifiedSince) throw new Error('Run installFixtonTriggers with verified email collection enabled.')
  if (response.getTimestamp().getTime() < verifiedSince) {
    console.warn('Skipped a response predating the verified collection window. Response ID: ' + responseId)
    return
  }
  if (!responseId || !email || !/^FXP-[0-9a-f]{64}$/.test(token)) {
    console.warn('Skipped a form response without a valid token or verified respondent email. Response ID: ' + responseId)
    return
  }
  const body = JSON.stringify({
    token, email, formId: form.getId(), responseId,
    submittedAt: response.getTimestamp().toISOString(), emailCollectionType: 'VERIFIED'
  })
  const timestamp = String(Math.floor(Date.now() / 1000))
  const digest = Utilities.computeHmacSha256Signature(timestamp + '.' + body, config.secret, Utilities.Charset.UTF_8)
    .map(byte => (byte & 255).toString(16).padStart(2, '0')).join('')
  const result = UrlFetchApp.fetch(config.endpoint, {
    method: 'post', contentType: 'application/json', payload: body,
    headers: { 'X-Fixton-Timestamp': timestamp, 'X-Fixton-Signature': 'v1=' + digest },
    followRedirects: false, muteHttpExceptions: true
  })
  const code = result.getResponseCode()
  const text = result.getContentText()
  if (code === 200 && /"result"\s*:\s*"(accepted|duplicate)"/.test(text)) return
  if (code === 422 && /"result"\s*:\s*"rejected"/.test(text)) {
    console.warn('Fixton rejected a form response. Response ID: ' + responseId)
    return
  }
  throw new Error('Fixton delivery will retry. HTTP ' + code + '. Response ID: ' + responseId)
}
