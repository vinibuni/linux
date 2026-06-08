# 바로채점 AI Linux 배포본

이 배포본은 문제 PDF/이미지 위에 S펜이나 스타일러스로 직접 쓴 필기를 AI가 읽고, 정답지 PDF/이미지와 비교해 채점하는 프로토타입입니다.

## 필요 조건

- Linux
- Node.js 18 이상
- Gemini API key

## 실행

압축을 푼 뒤 폴더로 이동합니다.

```bash
cd study-grader-ai
```

서버를 실행합니다.

```bash
bash start-ai-server.sh
```

또는 API 키를 미리 환경 변수로 넣고 실행할 수 있습니다.

```bash
export GEMINI_API_KEY="your_gemini_api_key"
bash start-ai-server.sh
```

브라우저에서 엽니다.

```text
http://localhost:8787
```

갤럭시탭에서 테스트하려면 Linux PC와 갤럭시탭을 같은 Wi-Fi에 연결한 뒤, 갤럭시탭 브라우저에서 아래 형식으로 엽니다.

```text
http://<Linux-PC-IP>:8787
```

## 옵션

포트 변경:

```bash
PORT=9000 bash start-ai-server.sh
```

모델 변경:

```bash
GEMINI_MODEL="gemini-2.5-flash-lite" bash start-ai-server.sh
```

## 사용 흐름

1. 문제지 PDF 또는 이미지를 올립니다.
2. 정답지 PDF 또는 이미지를 올립니다.
3. 문제지 화면 위에 바로 필기합니다.
4. 문제 수를 확인합니다.
5. AI 채점을 누릅니다.

## 구조

- `index.html`: 앱 화면
- `styles.css`: 화면 스타일
- `app.js`: PDF 위 필기, 파일 업로드, 채점 요청
- `server.js`: Gemini API와 통신하는 로컬 중간 서버
- `start-ai-server.sh`: Linux 실행 스크립트
- `package.json`: Node 실행 정보

## 참고

이 버전은 답안을 별도 칸에 옮겨 적지 않습니다. 앱은 문제지 위 필기 레이어를 서버로 보내고, 서버가 문제지 원본, 정답지, 필기 레이어를 AI에 전달해 내부 답안표를 만든 뒤 채점합니다.
