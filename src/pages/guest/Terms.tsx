// 이용 안내: 이 서비스가 무엇이고, 어떤 정보를 다루는지, 문제가 있는 내용을 어떻게 알리는지.
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Card } from '../../components/ui'

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t-2 border-ink-700 pt-5 first:border-t-0 first:pt-0">
      <h2 className="mb-2 text-base font-extrabold text-white">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-ink-100">{children}</div>
    </section>
  )
}

export default function Terms() {
  return (
    <div className="mx-auto max-w-2xl" data-testid="terms">
      <h1 className="text-[26px] leading-tight font-black tracking-tight text-white sm:text-4xl">이용 <span className="oh-mark">안내</span></h1>
      <Card className="mt-5 space-y-5 p-5">
        <Part title="이 서비스는">
          <p>홀덤 매장이 토너먼트 클락을 운영하고, 손님이 어느 매장에서 어떤 게임이 열리는지 볼 수 있게 돕는 안내 서비스입니다. 게임을 주최하거나 참가비·상금을 받거나 전달하지 않습니다.</p>
          <p>게임 일정, 참가 조건, 프라이즈, 이벤트 내용은 각 매장이 직접 올린 것입니다. 실제 내용은 매장에서 확인해 주세요. 화면에 보이는 금액 단위도 매장이 적은 그대로입니다.</p>
          <p>매장은 자기 매장이 있는 곳의 법과 규정을 지켜 게임을 운영할 책임이 있습니다.</p>
        </Part>
        <Part title="손님의 정보">
          <p>손님은 가입이나 로그인 없이 봅니다. 이 화면에서 이름·전화번호 같은 정보를 받지 않습니다. “지갑”만 따로 만들어 씁니다(아래).</p>
          <p>매장이 좌석을 정하려고 참가자의 이름(닉네임)을 적어 둘 수 있습니다. 매장이 좌석표를 공개한 게임에서만, 자리에 앉아 있는 사람의 이름과 자리가 손님 화면에 보입니다. 이름을 빼고 싶으면 매장에 말해 주세요. 매장이 게임을 지우면 함께 지워집니다.</p>
          <p>티켓을 쓰는 매장은 참가자를 회원으로 적어 둡니다(닉네임과, 같은 이름을 가려내는 짧은 메모). 이 정보는 그 매장의 계정과 서비스 관리자만 봅니다. 티켓은 매장이 회원에게 보내 주며(상금 포함), 받은 매장의 게임 참가에만 쓸 수 있고, 다른 사람에게 넘기거나 현금·물품으로 바꿀 수 없습니다. 대회사 티켓은 그 대회사의 협력 매장들이 회원 명단을 함께 쓰며, 협력 매장 어디서나 쓸 수 있습니다.</p>
          <p><Link to="/wallet" className="font-semibold text-gold-300 underline underline-offset-2">지갑</Link>은 내가 가진 티켓과 쓸 수 있는 곳을 보는 화면입니다. 만들 때 닉네임과 비밀번호만 받고(전화번호·이메일을 받지 않습니다), 비밀번호는 암호화해 저장해 관리자도 볼 수 없습니다. 연락처가 없으므로 비밀번호를 잊으면 되찾을 수 없고, 새로 만들어 매장에서 다시 연결해야 합니다. 지갑은 매장 직원이 연결 코드로 내 회원 이름에 이어 준 뒤에 보이며, 그 매장 계정에는 이어진 지갑의 닉네임이 보입니다. 지갑을 잇거나 끊은 일은 닉네임·지갑 번호와 함께 티켓 기록에 남고, 이 기록은 지갑을 없앤 뒤에도 남습니다. 지갑 화면의 “지갑 없애기”로 언제든 계정을 지울 수 있습니다(티켓은 매장에 남습니다). 로그인 상태는 지금 쓰는 브라우저에 저장됩니다.</p>
          <p>즐겨찾는 매장, 화면 모드(다크·라이트), 알림 소리 설정은 지금 쓰는 브라우저에만 저장되고 서버로 보내지 않습니다.</p>
          <p>서비스를 고치기 위해 두 가지를 셉니다. 어느 화면이 몇 번 열렸는지(누가 열었는지는 남기지 않습니다), 그리고 화면에서 오류가 났을 때 그 오류의 내용과 브라우저 종류입니다.</p>
        </Part>
        <Part title="매장의 정보">
          <p>매장 계정은 관리자가 만들어 드립니다. 아이디와 암호화된 비밀번호, 매장이 올린 매장 정보·게임·이벤트가 저장됩니다. 비밀번호는 관리자도 볼 수 없습니다.</p>
          <p><Link to="/apply" className="font-semibold text-gold-300 underline underline-offset-2">매장 등록 신청</Link>에 적은 매장 이름과 연락처는 등록 상담에만 쓰고, 처리가 끝난 뒤 30일이 지나면 지웁니다(처리하지 못한 신청은 90일).</p>
        </Part>
        <Part title="문제가 있는 내용">
          <p>이벤트·홍보물에 광고성 도배, 불법 행위 안내, 사실과 다른 내용이 있으면 그 홍보물을 열어 “신고”를 눌러 주세요. 관리자가 확인해 내릴 수 있습니다.</p>
        </Part>
        <Part title="알아 둘 점">
          <p>무료로 제공되는 서비스이며, 점검이나 장애로 잠시 멈출 수 있습니다. 클락의 남은 시간은 서버 시각 기준으로 계산되지만, 인터넷이 끊기면 화면이 늦을 수 있습니다.</p>
        </Part>
      </Card>
    </div>
  )
}
