// 운영자·관리자 화면의 뿌리. 로그인 상태는 이 아래에서만 다룬다.
import { Outlet } from 'react-router'
import { AuthProvider } from '../../auth/AuthProvider'

export default function StaffRoot() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  )
}
