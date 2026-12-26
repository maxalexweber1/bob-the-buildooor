import '../ui/theme.css';
import { render } from '@solidjs/web';
import { App } from './App';

const root = document.getElementById('root');
if (!root) throw new Error('popup root element missing');

render(() => <App />, root);
