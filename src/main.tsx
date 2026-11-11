// src/main.tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './styles.css';

interface AppErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<
  React.PropsWithChildren,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = {
    error: null,
  };

  static getDerivedStateFromError(
    error: Error,
  ): AppErrorBoundaryState {
    return {
      error,
    };
  }

  componentDidCatch(
    error: Error,
    errorInfo: React.ErrorInfo,
  ) {
    console.error(
      '[Renderer] React render failed:',
      error,
      errorInfo.componentStack,
    );
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    const { error } = this.state;

    if (!error) {
      return this.props.children;
    }

    return (
      <main
        style={{
          width: '100%',
          height: '100%',
          padding: '72px 32px 32px',
          overflow: 'auto',
          background: '#141516',
          color: '#f2f2f2',
          fontFamily:
            'ui-monospace, SFMono-Regular, Menlo, monospace',
        }}
      >
        <h1
          style={{
            marginBottom: 12,
            color: '#ff6b6b',
            fontSize: 20,
          }}
        >
          Renderer gặp lỗi khi mở Project
        </h1>
        <p
          style={{
            marginBottom: 16,
            color: '#b8b8b8',
            lineHeight: 1.6,
          }}
        >
          Giao diện được giữ lại để hiển thị lỗi thay vì tạo
          cửa sổ đen. Nội dung Project trên ổ đĩa không bị xóa.
        </p>
        <pre
          style={{
            padding: 16,
            overflow: 'auto',
            border: '1px solid #454545',
            borderRadius: 8,
            background: '#0d0e0f',
            color: '#ffd4d4',
            lineHeight: 1.5,
            whiteSpace: 'pre-wrap',
          }}
        >
          {error.stack || error.message}
        </pre>
        <button
          type="button"
          onClick={this.handleReload}
          style={{
            marginTop: 18,
            padding: '9px 14px',
            border: '1px solid #666',
            borderRadius: 6,
            background: '#26282a',
            color: '#fff',
            cursor: 'pointer',
          }}
        >
          Nạp lại giao diện
        </button>
      </main>
    );
  }
}

const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </React.StrictMode>
  );
}
