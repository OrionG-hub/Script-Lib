"""Build an unsigned, native Shortcuts workflow without embedding credentials."""

from pathlib import Path
import plistlib
import uuid


def make_shortcut():
    actions = []

    def text(value):
        if isinstance(value, dict):
            content = {'string': '\ufffc', 'attachmentsByRange': {'{0, 1}': value['Value']}}
        else:
            content = {'string': value, 'attachmentsByRange': {}}
        return {'WFSerializationType': 'WFTextTokenString', 'Value': content}

    def action(name, **parameters):
        identifier = str(uuid.uuid4()).upper()
        actions.append({
            'WFWorkflowActionIdentifier': 'is.workflow.actions.' + name,
            'WFWorkflowActionParameters': {**parameters, 'UUID': identifier},
        })
        return {
            'WFSerializationType': 'WFTextTokenAttachment',
            'Value': {'Type': 'ActionOutput', 'OutputUUID': identifier, 'OutputName': name},
        }

    action('comment', WFCommentActionText=(
        '在下方“文本”中管理账号，每行一个，可写“美国 | user@icloud.com”，也可只写账号。'
        '只填写账号，不填写密码。\n选择账号后复制账号并打开 TestFlight；退出、登录和验证仍需手动完成。'
        '密码请使用系统“密码”App。没有自动切换会话或绕过地区限制功能。'
    ))
    accounts = action('gettext', WFTextActionText='')
    lines = action('text.match', text=text(accounts),
                   WFMatchTextPattern=r'(?m)^[^\r\n]*\S[^\r\n]*', WFMatchTextCaseSensitive=True)
    chosen = action('choosefromlist', WFInput=lines,
                    WFChooseFromListActionPrompt='选择账号（复制后打开 TestFlight）',
                    WFChooseFromListActionSelectMultiple=False, WFChooseFromListActionSelectAll=False)
    account = action('text.replace', WFInput=text(chosen),
                     WFReplaceTextFind=r'^[^|｜\r\n]*[|｜][ \t]*', WFReplaceTextReplace=text(''),
                     WFReplaceTextRegularExpression=True, WFReplaceTextCaseSensitive=True)
    trimmed = action('text.replace', WFInput=text(account),
                     WFReplaceTextFind=r'^\s+|\s+$', WFReplaceTextReplace=text(''),
                     WFReplaceTextRegularExpression=True, WFReplaceTextCaseSensitive=True)
    action('setclipboard', WFInput=trimmed, WFLocalOnly=True)
    action('openapp', WFSelectedApp={'BundleIdentifier': 'com.apple.TestFlight', 'Name': 'TestFlight'},
           WFAppIdentifier='com.apple.TestFlight')
    return {
        'WFWorkflowName': 'TestFlight 账号助手',
        'WFWorkflowClientVersion': '4018.0.4',
        'WFWorkflowMinimumClientVersion': 900,
        'WFWorkflowMinimumClientVersionString': '900',
        'WFWorkflowIcon': {'WFWorkflowIconStartColor': 463140863, 'WFWorkflowIconGlyphNumber': 59845},
        'WFWorkflowActions': actions,
        'WFWorkflowImportQuestions': [{
            'Category': 'Parameter', 'ActionIndex': 1, 'ParameterKey': 'WFTextActionText',
            'Text': '填写账号列表，每行一个。例如：美国 | user@icloud.com。请勿填写密码；添加后可编辑“文本”修改列表。',
            'DefaultValue': '',
        }],
        'WFWorkflowTypes': [],
        'WFQuickActionSurfaces': [],
        'WFWorkflowInputContentItemClasses': [],
        'WFWorkflowOutputContentItemClasses': [],
        'WFWorkflowHasOutputFallback': False,
        'WFWorkflowHasShortcutInputVariables': False,
    }


def write_shortcut(path):
    Path(path).write_bytes(plistlib.dumps(make_shortcut(), fmt=plistlib.FMT_XML, sort_keys=False))


if __name__ == '__main__':
    write_shortcut(Path(__file__).with_name('TestFlight-Accounts.unsigned.shortcut'))
