# 가림 (Garim) — 공유 전 개인정보 마스킹 도구

텍스트나 텍스트가 들어 있는 PDF 속 휴대전화번호·이메일·주민등록번호·카드번호를 **브라우저 안에서** 찾아 가려 주는 정적 웹앱입니다. 입력한 내용은 서버로 전송되지 않습니다.

- 웹앱 실행 URL: (GitHub Pages 배포 후 기재)
- 작성자: 허성경
- 프로젝트 문서: `01_charter.md` ~ `07_check.md`
- 실행: `python -m http.server`로 서버를 띄워 접속하거나 GitHub Pages에서 열기
- 테스트: `node tests/detector.test.js`, `BASE=http://localhost:8765/ node tests/e2e.js` (Playwright 필요)
- 샘플 데이터는 모두 가상입니다.
