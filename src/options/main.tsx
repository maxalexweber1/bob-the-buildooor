import '../ui/theme.css';
import { render } from '@solidjs/web';
import { Options } from './Options';

const root = document.getElementById('root');
if (!root) throw new Error('options root element missing');

render(() => <Options />, root);
