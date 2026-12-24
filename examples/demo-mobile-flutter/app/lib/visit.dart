import 'package:file_selector/file_selector.dart';
import 'package:material_ui/material_ui.dart';

import 'signup.dart' show isoDate;
import 'ui.dart';

const _topicOptions = ['Sales', 'Support', 'Press'];

String _two(int n) => n.toString().padLeft(2, '0');

/// A time as the spec writes it: `09:05`.
String isoTime(TimeOfDay time) => '${_two(time.hour)}:${_two(time.minute)}';

/// "Book a visit": Flutter's date and time pickers, one after the other for the reminder, a
/// number, a phone, topics to tick, a colour, a switch, and a PDF and a picture from the
/// system's file picker. It sends nothing: once booked, it lists what it was given.
class VisitForm extends StatefulWidget {
  const VisitForm({super.key});

  @override
  State<VisitForm> createState() => _VisitFormState();
}

class _VisitFormState extends State<VisitForm> {
  final _guests = TextEditingController();
  final _phone = TextEditingController();
  final _colour = TextEditingController();
  final _topics = <String>{};
  DateTime? _day;
  TimeOfDay? _time;
  String? _reminder;
  bool _newsletter = false;
  String? _brief;
  String? _photo;
  Map<String, String> _errors = {};
  bool _booked = false;

  @override
  void dispose() {
    _guests.dispose();
    _phone.dispose();
    _colour.dispose();
    super.dispose();
  }

  Future<DateTime?> _askDay() => showDatePicker(
    context: context,
    initialDate: _day,
    firstDate: DateTime(2024),
    lastDate: DateTime(2030, 12, 31),
  );

  Future<TimeOfDay?> _askTime() => showTimePicker(
    context: context,
    initialTime: _time ?? const TimeOfDay(hour: 9, minute: 0),
  );

  Future<void> _pickReminder() async {
    final day = await _askDay();
    if (day == null || !mounted) return;
    final time = await _askTime();
    if (time == null) return;
    setState(() => _reminder = '${isoDate(day)}T${isoTime(time)}');
  }

  Future<XFile?> _askFile(String type, String extension) => openFile(
    acceptedTypeGroups: [
      XTypeGroup(mimeTypes: [type], extensions: [extension]),
    ],
  );

  Future<void> _pickBrief() async {
    final file = await _askFile('application/pdf', 'pdf');
    if (file == null) return;
    final size = await file.length();
    setState(() => _brief = '${file.name}, $size bytes');
  }

  Future<void> _pickPhoto() async {
    final file = await _askFile('image/png', 'png');
    if (file == null) return;
    final size = await file.length();
    setState(() => _photo = '$size bytes');
  }

  void _submit() {
    final errors = <String, String>{};
    if (_day == null) errors['day'] = 'Pick a day';
    if (_time == null) errors['time'] = 'Pick a time';
    final guests = int.tryParse(_guests.text);
    if (_guests.text.isEmpty) {
      errors['guests'] = 'Enter how many guests';
    } else if (guests == null) {
      errors['guests'] = 'Enter a whole number';
    } else if (guests < 1) {
      errors['guests'] = 'Bring 1 guest or more';
    } else if (guests > 20) {
      errors['guests'] = 'Bring 20 guests or fewer';
    }
    if (_colour.text.isNotEmpty &&
        !RegExp(
          r'^#[0-9a-f]{6}$',
          caseSensitive: false,
        ).hasMatch(_colour.text)) {
      errors['colour'] = 'Use #rrggbb';
    }
    setState(() {
      _errors = errors;
      _booked = errors.isEmpty;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_booked) {
      final lines = {
        'day': isoDate(_day!),
        'time': isoTime(_time!),
        'reminder': _reminder,
        'guests': _guests.text,
        'phone': _phone.text,
        'topics': (_topics.toList()..sort()).join(', '),
        'colour': _colour.text,
        'newsletter': _newsletter ? 'yes' : 'no',
        'brief': _brief,
        'photo': _photo,
      };
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Success('Visit booked'),
          for (final MapEntry(:key, :value) in lines.entries)
            Semantics(container: true, child: Text('$key: ${value ?? ''}')),
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Book your visit',
          style: Theme.of(context).textTheme.headlineSmall,
        ),
        const SizedBox(height: 16),
        _Picker(
          id: 'day',
          label: 'Day',
          shown: _day == null ? 'Choose a day' : isoDate(_day!),
          error: _errors['day'],
          onPressed: () async {
            final day = await _askDay();
            if (day != null) setState(() => _day = day);
          },
        ),
        _Picker(
          id: 'time',
          label: 'Time',
          shown: _time == null ? 'Choose a time' : isoTime(_time!),
          error: _errors['time'],
          onPressed: () async {
            final time = await _askTime();
            if (time != null) setState(() => _time = time);
          },
        ),
        _Picker(
          id: 'reminder',
          label: 'Reminder',
          shown: _reminder ?? 'Choose a day and time',
          onPressed: _pickReminder,
        ),
        LabelledField(
          id: 'guests',
          label: 'Guests',
          controller: _guests,
          error: _errors['guests'],
          keyboard: TextInputType.number,
        ),
        LabelledField(
          id: 'phone',
          label: 'Phone',
          controller: _phone,
          keyboard: TextInputType.phone,
        ),
        const Text('Topics'),
        Semantics(
          identifier: 'topics',
          container: true,
          child: Column(
            children: [
              for (final topic in _topicOptions)
                Semantics(
                  identifier: 'topics-${topic.toLowerCase()}',
                  child: CheckboxListTile(
                    value: _topics.contains(topic),
                    title: Text(topic),
                    onChanged: (on) => setState(
                      () => on ?? false
                          ? _topics.add(topic)
                          : _topics.remove(topic),
                    ),
                  ),
                ),
            ],
          ),
        ),
        LabelledField(
          id: 'colour',
          label: 'Colour',
          controller: _colour,
          error: _errors['colour'],
        ),
        Semantics(
          identifier: 'newsletter',
          child: SwitchListTile(
            value: _newsletter,
            title: const Text('Newsletter'),
            onChanged: (on) => setState(() => _newsletter = on),
          ),
        ),
        _Picker(
          id: 'brief',
          label: 'Brief',
          shown: _brief ?? 'Choose a PDF',
          onPressed: _pickBrief,
        ),
        _Picker(
          id: 'photo',
          label: 'Photo',
          shown: _photo ?? 'Choose a photo',
          onPressed: _pickPhoto,
        ),
        SubmitButton(label: 'Book', onPressed: _submit),
      ],
    );
  }
}

/// A field that opens a picker: a button that shows what was picked, its error below it.
class _Picker extends StatelessWidget {
  const _Picker({
    required this.id,
    required this.label,
    required this.shown,
    required this.onPressed,
    this.error,
  });

  final String id;
  final String label;
  final String shown;
  final String? error;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label),
          Semantics(
            identifier: id,
            container: true,
            child: OutlinedButton(onPressed: onPressed, child: Text(shown)),
          ),
          FieldError(id: id, error: error),
        ],
      ),
    );
  }
}
