// 운영자만 쓰는 화면의 묶음: 직원 계정으로 이 주소를 열면 대시보드로 돌려보낸다.
// 화면 이동만 막는 것이고, 데이터는 서버가 요청마다 따로 확인한다 (직원에게는 설정 데이터가 내려가지 않는다).
import { Navigate, Outlet } from 'react-router'
import { useIsOperator } from '../../auth/AuthProvider'

export default function OperatorOnly() {
  if (!useIsOperator()) return <Navigate to="/store" replace />
  return <Outlet />
}
