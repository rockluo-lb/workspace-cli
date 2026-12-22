import { QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { client, login } from './api/client';
import { App } from './App';
import './shared/style.module.css';

const root = createRoot(document.getElementById('root')!);
login()
	.then(() =>
		root.render(
			<ConfigProvider
				locale={zhCN}
				theme={{
					token: {
						colorPrimary: '#405bd6',
						borderRadius: 9,
						colorText: '#1c273f',
						colorBorder: '#dce1eb',
						fontFamily: 'inherit',
					},
					components: {
						Table: { headerBg: '#f7f8fb', headerColor: '#667189', headerSplitColor: 'transparent' },
					},
				}}
			>
				<QueryClientProvider client={client}>
					<BrowserRouter>
						<App />
					</BrowserRouter>
				</QueryClientProvider>
			</ConfigProvider>
		)
	)
	.catch(() => root.render('连接失败，请刷新页面。'));
