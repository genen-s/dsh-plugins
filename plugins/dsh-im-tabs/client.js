/**
 * Client half of `@local/dsh-im-tabs`.
 *
 * Renders one switch row in `conversation.composer.dock` — the ambient strip
 * directly below the composer card. The row lists the ordinary-session entry
 * first, then every enabled IM channel in the connector's own account order.
 * A click opens the channel's most recent session through `uiWorkspace`;
 * the ordinary entry returns to the last ordinary session.
 *
 * Data comes from the Host half's `/api/dsh-im-tabs/snapshot` route; the row
 * renders nothing while that route is unavailable, so a profile without the
 * IM connector simply has no switch row.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-im-tabs',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dsh-im-tabs'
    const ENDPOINT = '/api/dsh-im-tabs/snapshot'
    const REFRESH_MS = 20000
    const IM_LEGACY_PREFIX = 'im:'
    const IM_SESSION_PREFIX = 'dsh-im-session-'

    /** Brand dots for the channel families this connector supports. */
    const PLATFORM_DOTS = {
      weixin: '#07C160',
      wecom: '#3370FF',
      qq: '#1EBAFC',
      feishu: '#3370FF',
      lark: '#3370FF',
      dingtalk: '#1677FF',
      telegram: '#26A5E4',
      discord: '#5865F2',
      slack: '#4A154B',
    }

    const FALLBACK_TEXT = {
      label: '会话通道切换',
      normal: '普通会话',
      normalTip: '回到普通会话',
      channelTip: '切换到该 IM 通道',
    }

    /** Client-side dictionary; the Host locale files describe the plugin itself. */
    const DICTS = {
      zh: {
        label: '会话通道切换',
        normal: '普通会话',
        normalTip: '回到普通会话',
        channelTip: '切换到该 IM 通道',
      },
      en: {
        label: 'Session channel switcher',
        normal: 'Sessions',
        normalTip: 'Back to ordinary sessions',
        channelTip: 'Switch to this IM channel',
      },
    }

    /** Service accessor installed by `apply`; undefined before that. */
    const runtime = { get: () => undefined }
    let translate

    function service(name) {
      try {
        return runtime.get(name)
      } catch {
        return undefined
      }
    }

    /** Localized text, falling back to the Chinese defaults. */
    function text(key) {
      if (translate === undefined) {
        const locale = service('locale')
        translate = locale && typeof locale.bind === 'function' ? locale.bind(NS) : null
      }
      if (translate) {
        const value = translate(key)
        if (typeof value === 'string' && value.length > 0 && value !== key) return value
      }
      return FALLBACK_TEXT[key] || key
    }

    function isImSession(sessionId) {
      return (
        typeof sessionId === 'string' &&
        (sessionId.startsWith(IM_LEGACY_PREFIX) || sessionId.startsWith(IM_SESSION_PREFIX))
      )
    }

    function sessionIdsOf(channel) {
      return Array.isArray(channel && channel.sessionIds) ? channel.sessionIds : []
    }

    /** Open one session in the main view. */
    function openSession(sessionId) {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return
      const workspace = service('uiWorkspace')
      if (workspace && typeof workspace.openSession === 'function') workspace.openSession(sessionId)
    }

    /** Last ordinary session observed by this module; survives unmounts. */
    let lastNormalSessionId = ''

    /** The ordinary-session target: last visited, else the newest non-IM session. */
    function normalSessionTarget() {
      if (lastNormalSessionId) return lastNormalSessionId
      const sessions = service('sessions')
      const list = sessions && sessions.list
      const snapshot = list && typeof list.getSnapshot === 'function' ? list.getSnapshot() : undefined
      const ids = snapshot && Array.isArray(snapshot.ids) ? snapshot.ids : []
      for (const id of ids) {
        if (!isImSession(id)) return id
      }
      return ''
    }

    /** Shared channel snapshot: one fetch per mounted row, refreshed on a timer. */
    const channelStore = createChannelStore()

    function createChannelStore() {
      const listeners = new Set()
      let current = Object.freeze({ status: 'idle', channels: [] })
      let timer
      let inflight = false

      function publish(next) {
        current = Object.freeze(next)
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch {
            /* a broken row must not stop the others */
          }
        }
      }

      async function load() {
        if (inflight) return
        inflight = true
        try {
          const response = await fetch(ENDPOINT, {
            cache: 'no-store',
            credentials: 'same-origin',
          })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const data = await response.json()
          const channels = Array.isArray(data && data.channels)
            ? data.channels.filter(
                (channel) =>
                  channel &&
                  typeof channel === 'object' &&
                  typeof channel.id === 'string' &&
                  channel.id.length > 0,
              )
            : []
          publish({ status: 'ready', channels })
        } catch {
          publish({ status: 'error', channels: current.channels })
        } finally {
          inflight = false
        }
      }

      function onFocus() {
        void load()
      }

      return {
        subscribe(listener) {
          listeners.add(listener)
          if (listeners.size === 1) {
            void load()
            timer = window.setInterval(() => void load(), REFRESH_MS)
            window.addEventListener('focus', onFocus)
          }
          return () => {
            listeners.delete(listener)
            if (listeners.size === 0) {
              if (timer !== undefined) window.clearInterval(timer)
              timer = undefined
              window.removeEventListener('focus', onFocus)
            }
          }
        },
        getSnapshot() {
          return current
        },
      }
    }

    const rowStyle = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexWrap: 'wrap',
      gap: 6,
      width: '100%',
      boxSizing: 'border-box',
      padding: '2px 12px 8px',
    }

    const pillBase = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      height: 24,
      padding: '0 10px',
      borderRadius: 999,
      border: '1px solid var(--dsw-alias-border-l2)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-secondary)',
      font: 'inherit',
      fontSize: 12,
      lineHeight: '22px',
      cursor: 'pointer',
      maxWidth: '100%',
      overflow: 'hidden',
      transition: 'background-color 120ms ease, border-color 120ms ease, color 120ms ease',
    }

    const pillHover = {
      background: 'var(--dsw-alias-interactive-bg-hover)',
      borderColor: 'var(--dsw-alias-border-l3)',
      color: 'var(--dsw-alias-label-primary)',
    }

    const pillActive = {
      background: 'var(--dsw-alias-bg-layer-3)',
      borderColor: 'var(--dsw-alias-brand-primary)',
      color: 'var(--dsw-alias-label-primary)',
      fontWeight: 500,
    }

    const pillDisabled = {
      opacity: 0.55,
      cursor: 'default',
    }

    const labelStyle = {
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      maxWidth: '12em',
    }

    const dotStyle = {
      display: 'inline-block',
      flex: '0 0 auto',
      width: 6,
      height: 6,
      borderRadius: '50%',
    }

    function Pill(props) {
      const [hover, setHover] = React.useState(false)
      const style = Object.assign(
        {},
        pillBase,
        props.active ? pillActive : null,
        hover && !props.disabled && !props.active ? pillHover : null,
        hover && !props.disabled && props.active
          ? { background: 'var(--dsw-alias-interactive-bg-hover-solid)' }
          : null,
        props.disabled ? pillDisabled : null,
      )
      return h(
        'button',
        {
          type: 'button',
          role: 'tab',
          'aria-selected': props.active ? 'true' : 'false',
          'aria-label': props.label,
          title: props.title || undefined,
          disabled: Boolean(props.disabled),
          style,
          onClick: props.disabled ? undefined : props.onClick,
          onMouseEnter: () => setHover(true),
          onMouseLeave: () => setHover(false),
        },
        props.dot
          ? h('span', {
              key: 'dot',
              'aria-hidden': 'true',
              style: Object.assign({ background: props.dot }, dotStyle),
            })
          : null,
        h('span', { key: 'label', style: labelStyle }, props.label),
      )
    }

    function ImTabs(props) {
      const [channels, setChannels] = React.useState(channelStore.getSnapshot())
      const [, setLocaleTick] = React.useState(0)

      React.useEffect(() => {
        const unsubscribe = channelStore.subscribe(() => setChannels(channelStore.getSnapshot()))
        return unsubscribe
      }, [])

      React.useEffect(() => {
        const locale = service('locale')
        if (!locale || typeof locale.subscribe !== 'function') return undefined
        return locale.subscribe(() => setLocaleTick((tick) => tick + 1))
      }, [])

      const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''

      React.useEffect(() => {
        if (sessionId.length > 0 && !isImSession(sessionId)) lastNormalSessionId = sessionId
      }, [sessionId])

      const list = channels.channels
      if (channels.status !== 'ready' || list.length === 0) return null

      let activeChannelId = ''
      for (const channel of list) {
        if (sessionIdsOf(channel).includes(sessionId)) {
          activeChannelId = channel.id
          break
        }
      }
      const activeNormal = sessionId.length > 0 && activeChannelId === '' && !isImSession(sessionId)

      const items = [
        h(Pill, {
          key: 'normal',
          label: text('normal'),
          title: text('normalTip'),
          active: activeNormal,
          disabled: normalSessionTarget() === '',
          onClick: () => openSession(normalSessionTarget()),
        }),
      ]

      for (const channel of list) {
        const title = channel.title ? `${channel.name} · ${channel.title}` : text('channelTip')
        items.push(
          h(Pill, {
            key: channel.id,
            label: channel.name || channel.id,
            title,
            dot: PLATFORM_DOTS[channel.platform] || 'var(--dsw-alias-label-tertiary)',
            active: activeChannelId === channel.id,
            disabled: typeof channel.sessionId !== 'string' || channel.sessionId.length === 0,
            onClick: () => openSession(channel.sessionId),
          }),
        )
      }

      return h(
        'div',
        {
          role: 'tablist',
          'aria-label': text('label'),
          style: rowStyle,
        },
        items,
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        runtime.get = (name) => (typeof ctx.get === 'function' ? ctx.get(name) : undefined)

        const locale = service('locale')
        if (locale && typeof locale.register === 'function') {
          try {
            const register = () => locale.register(NS, DICTS)
            if (typeof ctx.effect === 'function') ctx.effect(register)
            else register()
          } catch {
            /* an occupied namespace keeps the fallback strings */
          }
        }

        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.composer.dock',
              id: 'im-tabs',
              order: 3,
            },
            ImTabs,
          ),
        )
      },
    }
  },
})
