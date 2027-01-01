// 알림 소리 켜기/끄기. 이 기기(브라우저)에만 적용되고 다음에 열어도 기억한다.
import { useSyncExternalStore } from 'react'
import { alertSoundState, setAlertSound, subscribeAlertSound, unlockAlertSound } from '../lib/alert-sound'
import { BellIcon, BellOffIcon } from './icons'

export function AlertSoundButton({ className }: { className?: string }) {
  const state = useSyncExternalStore(subscribeAlertSound, alertSoundState)
  const label = state === 'on' ? '알림 소리 켜짐' : state === 'waiting' ? '눌러서 알림 소리 켜기' : '알림 소리 꺼짐'
  const title = state === 'on'
    ? '레벨이 바뀌거나 브레이크가 시작·종료될 때 이 기기에서 소리가 납니다. 누르면 끕니다.'
    : state === 'waiting'
      ? '브라우저는 화면을 한 번 눌러야 소리를 낼 수 있습니다. 눌러 주세요.'
      : '누르면 레벨 변경·브레이크 시작/종료 때 이 기기에서 소리가 납니다.'
  return (
    <button
      type="button"
      className={className}
      title={title}
      aria-pressed={state !== 'off'}
      onClick={() => void (state === 'waiting' ? unlockAlertSound() : setAlertSound(state === 'off'))}
      data-testid="alert-sound"
      data-state={state}
    >
      {state === 'off' ? <BellOffIcon /> : <BellIcon />} {label}
    </button>
  )
}
