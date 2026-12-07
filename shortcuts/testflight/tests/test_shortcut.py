import importlib.util
import plistlib
from pathlib import Path
import re
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('build', ROOT / 'build.py')
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


def simulate(shortcut, account_text, choice):
    """Model only the native actions used here; this is not an iOS runtime."""
    actions = shortcut['WFWorkflowActions']
    question = shortcut['WFWorkflowImportQuestions'][0]
    actions[question['ActionIndex']]['WFWorkflowActionParameters'][question['ParameterKey']] = account_text
    outputs = {}
    result = {'clipboard': None, 'opened': None, 'choices': []}

    def value(item):
        if isinstance(item, dict):
            if item['WFSerializationType'] == 'WFTextTokenString':
                content = item['Value']
                attachment = content['attachmentsByRange'].get('{0, 1}')
                return outputs[attachment['OutputUUID']] if attachment else content['string']
            return outputs[item['Value']['OutputUUID']]
        return item

    for action in actions:
        kind = action['WFWorkflowActionIdentifier'].removeprefix('is.workflow.actions.')
        params = action['WFWorkflowActionParameters']
        output = None
        if kind == 'comment':
            continue
        if kind == 'gettext':
            output = params['WFTextActionText']
        elif kind == 'text.match':
            output = re.findall(params['WFMatchTextPattern'], value(params['text']))
        elif kind == 'choosefromlist':
            result['choices'] = value(params['WFInput'])
            if choice is None or not result['choices']:
                return result
            output = result['choices'][choice]
        elif kind == 'text.replace':
            output = re.sub(params['WFReplaceTextFind'], value(params['WFReplaceTextReplace']), value(params['WFInput']))
        elif kind == 'setclipboard':
            result['clipboard'] = value(params['WFInput'])
        elif kind == 'openapp':
            result['opened'] = params['WFSelectedApp']['BundleIdentifier']
        else:
            raise AssertionError(f'Unexpected action: {kind}')
        if 'UUID' in params:
            outputs[params['UUID']] = output
    return result


class UnitTests(unittest.TestCase):
    def test_account_matching_ignores_blank_lines(self):
        shortcut = build.make_shortcut()
        action = next(a for a in shortcut['WFWorkflowActions'] if a['WFWorkflowActionIdentifier'].endswith('text.match'))
        self.assertEqual(re.findall(action['WFWorkflowActionParameters']['WFMatchTextPattern'], '\nUS | one@icloud.com\r\n \t\nHK | two@icloud.com\n'), ['US | one@icloud.com', 'HK | two@icloud.com'])

    def test_strip_label_and_whitespace(self):
        cases = [('美区 | me@icloud.com ', 'me@icloud.com'), ('备用｜second@icloud.com', 'second@icloud.com'),
                 ('me+beta@icloud.com', 'me+beta@icloud.com'), ('手机 | +8613800000000', '+8613800000000')]
        actions = [a['WFWorkflowActionParameters'] for a in build.make_shortcut()['WFWorkflowActions'] if a['WFWorkflowActionIdentifier'].endswith('text.replace')]
        for text, expected in cases:
            with self.subTest(text=text):
                for action in actions:
                    text = re.sub(action['WFReplaceTextFind'], action['WFReplaceTextReplace']['Value']['string'], text)
                self.assertEqual(text, expected)

    def test_generated_file_round_trips_and_has_no_account_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'test.shortcut'
            build.write_shortcut(path)
            shortcut = plistlib.loads(path.read_bytes())
        question = shortcut['WFWorkflowImportQuestions'][0]
        self.assertEqual(shortcut['WFWorkflowActions'][question['ActionIndex']]['WFWorkflowActionParameters'][question['ParameterKey']], '')
        self.assertEqual(question['DefaultValue'], '')


class IntegrationTests(unittest.TestCase):
    def test_import_config_select_copy_and_open(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'test.shortcut'
            build.write_shortcut(path)
            result = simulate(plistlib.loads(path.read_bytes()), '美国 | first@icloud.com\n香港 | second@icloud.com', 1)
        self.assertEqual(result['choices'], ['美国 | first@icloud.com', '香港 | second@icloud.com'])
        self.assertEqual(result['clipboard'], 'second@icloud.com')
        self.assertEqual(result['opened'], 'com.apple.TestFlight')

    def test_cancel_never_copies_or_opens(self):
        result = simulate(build.make_shortcut(), 'one@icloud.com', None)
        self.assertIsNone(result['clipboard'])
        self.assertIsNone(result['opened'])

    def test_phone_account(self):
        result = simulate(build.make_shortcut(), '备用｜+8613800000000', 0)
        self.assertEqual(result['clipboard'], '+8613800000000')
        self.assertEqual(result['opened'], 'com.apple.TestFlight')

    def test_empty_configuration_has_no_side_effects(self):
        result = simulate(build.make_shortcut(), '\n  \n', 0)
        self.assertEqual(result['choices'], [])
        self.assertIsNone(result['clipboard'])
        self.assertIsNone(result['opened'])


if __name__ == '__main__':
    unittest.main()
